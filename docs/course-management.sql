-- Safe duplicate-course management. No real course is merged by this migration.
create table if not exists public.training_course_merges (
  source_course_id uuid primary key references public.training_courses(id),
  target_course_id uuid not null references public.training_courses(id),
  merged_by uuid not null references public.training_admin_users(id),
  merged_at timestamptz not null default now(),
  source_was_active boolean not null,
  slot_ids uuid[] not null default '{}',
  booking_ids uuid[] not null default '{}',
  copied_source_message boolean not null default false,
  check(source_course_id<>target_course_id)
);
alter table public.training_course_merges enable row level security;
revoke all on public.training_course_merges from public,anon,authenticated;
grant select on public.training_course_merges to service_role;

create or replace function public.training_course_management_info(p_course_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'id',c.id,'name',c.name,'slug',c.slug,'is_active',c.is_active,
    'has_custom_message',exists(select 1 from public.training_course_messages m where m.course_id=c.id and nullif(btrim(m.whatsapp_template),'') is not null),
    'counts',jsonb_build_object(
      'slots',(select count(*) from public.training_slots s where s.course_id=c.id),
      'active_bookings',(select count(*) from public.training_bookings b where b.course_id=c.id and b.cancelled_at is null),
      'total_bookings',(select count(*) from public.training_bookings b where b.course_id=c.id),
      'exam_students',(select count(*) from public.training_exam_students es join public.training_bookings b on b.id=es.booking_id where b.course_id=c.id),
      'exam_batches',(select count(*) from public.training_exam_batches b where b.course_id=c.id or b.slot_id in(select s.id from public.training_slots s where s.course_id=c.id)),
      'question_banks',(select count(*) from public.training_sondagem_banks b where b.course_id=c.id or b.slot_id in(select s.id from public.training_slots s where s.course_id=c.id)),
      'drafts',(select count(*) from public.training_sondagem_drafts d where d.course_id=c.id or d.slot_id in(select s.id from public.training_slots s where s.course_id=c.id))
    ),
    'slot_dates',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'date',s.slot_date,'time',s.slot_time,'active_bookings',(select count(*) from public.training_bookings b where b.slot_id=s.id and b.cancelled_at is null)) order by s.slot_date,s.slot_time) from public.training_slots s where s.course_id=c.id),'[]'::jsonb)
  ) from public.training_courses c where c.id=p_course_id;
$$;
revoke all on function public.training_course_management_info(uuid) from public,anon,authenticated;

create or replace function public.training_admin_course_management_preview(p_session_token text,p_course_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  src jsonb; target_info jsonb; targets jsonb:='[]'; target_record record; counts jsonb;
  can_delete boolean:=true; source_reason text; delete_reason text; target_reason text;
  message_action text; any_merge boolean:=false;
begin
  perform public.training_admin_require_session(p_session_token);
  src:=public.training_course_management_info(p_course_id);
  if src is null then raise exception 'Curso não encontrado.'; end if;
  counts:=src->'counts';
  if (counts->>'slots')::bigint>0 or (counts->>'total_bookings')::bigint>0 or coalesce((counts->>'exam_students')::bigint,0)>0 or (counts->>'exam_batches')::bigint>0 or (counts->>'question_banks')::bigint>0 or (counts->>'drafts')::bigint>0 then
    can_delete:=false;delete_reason:='Este curso possui turmas, inscrições ou histórico. Use a unificação para preservar os registros.';
  elsif exists(select 1 from public.training_course_phone_scopes s where s.phone_scope_course_id=p_course_id and s.course_id<>p_course_id)
    or exists(select 1 from public.training_course_phone_claims c where c.course_id=p_course_id and c.active_count>0)
    or exists(select 1 from public.training_course_merges m where m.source_course_id=p_course_id or m.target_course_id=p_course_id) then
    can_delete:=false;delete_reason:='Este curso é referência de outros registros e precisa ser preservado.';
  end if;
  if exists(select 1 from public.training_course_merges m where m.source_course_id=p_course_id or m.target_course_id=p_course_id) then
    source_reason:='Este curso já participa de uma unificação. O registro é preservado no histórico.';
  elsif coalesce((src->>'is_active')::boolean,false)=false then
    source_reason:='O curso de origem precisa estar ativo para esta unificação.';
  elsif coalesce((counts->>'exam_students')::bigint,0)>0 or (counts->>'exam_batches')::bigint>0 or (counts->>'question_banks')::bigint>0 or (counts->>'drafts')::bigint>0 then
    source_reason:='Este curso possui provas, bancos de questões ou rascunhos. A unificação foi bloqueada para preservar as avaliações.';
  elsif exists(select 1 from public.training_bookings b join public.training_slots s on s.id=b.slot_id where (b.course_id=p_course_id or s.course_id=p_course_id) and b.course_id<>s.course_id) then
    source_reason:='Há inscrições com vínculo de curso inconsistente. Revise os registros antes de unificar.';
  end if;
  for target_record in
    select target.id from public.training_courses source
    join public.training_course_clients sc on sc.course_id=source.id
    join public.training_course_clients tc on tc.client_id=sc.client_id and tc.course_id<>source.id
    join public.training_courses target on target.id=tc.course_id
    where source.id=p_course_id and target.is_active
      and lower(regexp_replace(btrim(target.name),'\s+',' ','g'))=lower(regexp_replace(btrim(source.name),'\s+',' ','g'))
      and not exists(select 1 from public.training_course_merges m where m.source_course_id=target.id)
    order by target.created_at,target.id
  loop
    target_info:=public.training_course_management_info(target_record.id);target_reason:=source_reason;
    if target_reason is null and public.training_course_phone_scope(p_course_id)<>public.training_course_phone_scope(target_record.id) then
      target_reason:='Os cursos possuem controles de telefone diferentes. Esta unificação exige revisão técnica para não afetar inscrições.';
    end if;
    if target_reason is null and exists(select 1 from public.training_slots a join public.training_slots b on a.slot_date=b.slot_date and a.slot_time=b.slot_time where a.course_id=p_course_id and b.course_id=target_record.id) then
      target_reason:='Os dois cursos possuem turmas no mesmo dia e horário. Revise essas turmas antes de unificar.';
    end if;
    message_action:=case when (src->>'has_custom_message')::boolean and not (target_info->>'has_custom_message')::boolean then 'copy_source_to_empty_target' else 'keep_target' end;
    targets:=targets||jsonb_build_array(target_info||jsonb_build_object('can_merge',target_reason is null,'reason',target_reason,'message_action',message_action,'message_conflict',exists(select 1 from public.training_course_messages a join public.training_course_messages b on b.course_id=target_record.id where a.course_id=p_course_id and nullif(btrim(a.whatsapp_template),'') is not null and nullif(btrim(b.whatsapp_template),'') is not null and a.whatsapp_template<>b.whatsapp_template)));
    any_merge:=any_merge or target_reason is null;
  end loop;
  return jsonb_build_object('source',src,'targets',targets,'can_delete',can_delete,'can_merge',any_merge,
    'delete_reason',delete_reason,'merge_reason',coalesce(source_reason,case when jsonb_array_length(targets)=0 then 'Não há outro curso ativo com o mesmo nome para este cliente.' end),
    'reason',coalesce(source_reason,delete_reason),
    'notice','A origem ficará arquivada. IDs, participantes, nomes, horários e status serão preservados. A mensagem da origem só será copiada se o destino não tiver mensagem personalizada.');
end;
$$;
revoke all on function public.training_admin_course_management_preview(text,uuid) from public;
grant execute on function public.training_admin_course_management_preview(text,uuid) to anon,authenticated;

create or replace function public.training_admin_delete_empty_course(p_session_token text,p_course_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare preview jsonb;
begin
  perform public.training_admin_require_session(p_session_token);
  perform set_config('lock_timeout','3s',true);
  lock table public.training_courses,public.training_slots,public.training_bookings,public.training_exam_batches,public.training_sondagem_banks,public.training_sondagem_drafts in share row exclusive mode;
  preview:=public.training_admin_course_management_preview(p_session_token,p_course_id);
  if not (preview->>'can_delete')::boolean then raise exception '%',preview->>'delete_reason'; end if;
  delete from public.training_course_messages where course_id=p_course_id;
  delete from public.training_course_clients where course_id=p_course_id;
  delete from public.training_course_phone_claims where course_id=p_course_id and active_count=0;
  delete from public.training_course_phone_scopes where course_id=p_course_id;
  delete from public.training_courses where id=p_course_id;
  return jsonb_build_object('success',true,'deleted_course_id',p_course_id);
end;
$$;
revoke all on function public.training_admin_delete_empty_course(text,uuid) from public;
grant execute on function public.training_admin_delete_empty_course(text,uuid) to anon,authenticated;

create or replace function public.training_admin_merge_duplicate_course(p_session_token text,p_source_course_id uuid,p_target_course_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  admin_id uuid; preview jsonb; selected jsonb; source_active boolean;
  slots uuid[]; bookings uuid[]; copied boolean:=false; capture_mode "char";
begin
  admin_id:=public.training_admin_require_session(p_session_token);
  if p_source_course_id is null or p_target_course_id is null or p_source_course_id=p_target_course_id then raise exception 'Escolha cursos de origem e destino diferentes.'; end if;
  perform set_config('lock_timeout','3s',true);
  lock table public.training_courses,public.training_slots,public.training_bookings,public.training_exam_batches,public.training_sondagem_banks,public.training_sondagem_drafts,public.training_course_messages in share row exclusive mode;
  preview:=public.training_admin_course_management_preview(p_session_token,p_source_course_id);
  select t into selected from jsonb_array_elements(preview->'targets') t where t->>'id'=p_target_course_id::text;
  if selected is null then raise exception 'Selecione um curso ativo com o mesmo nome e do mesmo cliente.'; end if;
  if not (selected->>'can_merge')::boolean then raise exception '%',coalesce(selected->>'reason','A unificação não é permitida para estes cursos.'); end if;
  select is_active into source_active from public.training_courses where id=p_source_course_id;
  select coalesce(array_agg(id order by id),'{}'::uuid[]) into slots from public.training_slots where course_id=p_source_course_id;
  select coalesce(array_agg(id order by id),'{}'::uuid[]) into bookings from public.training_bookings where course_id=p_source_course_id;
  insert into public.training_course_merges(source_course_id,target_course_id,merged_by,source_was_active,slot_ids,booking_ids,copied_source_message)
    values(p_source_course_id,p_target_course_id,admin_id,source_active,slots,bookings,selected->>'message_action'='copy_source_to_empty_target');
  if selected->>'message_action'='copy_source_to_empty_target' then
    insert into public.training_course_messages(course_id,whatsapp_template,updated_at)
      select p_target_course_id,whatsapp_template,now() from public.training_course_messages where course_id=p_source_course_id
      on conflict(course_id) do update set whatsapp_template=excluded.whatsapp_template,updated_at=excluded.updated_at
      where nullif(btrim(public.training_course_messages.whatsapp_template),'') is null;
    copied:=found;
  end if;
  -- This is metadata unification, not a reschedule: suppress only the notification-capture
  -- trigger while all writes to slots are locked. Transaction rollback restores its state on error.
  select tgenabled into capture_mode from pg_trigger where tgrelid='public.training_slots'::regclass and tgname='trg_training_capture_slot_change' and not tgisinternal;
  if capture_mode in ('O','A','R') then alter table public.training_slots disable trigger trg_training_capture_slot_change; end if;
  update public.training_slots set course_id=p_target_course_id where id=any(slots);
  if capture_mode='O' then alter table public.training_slots enable trigger trg_training_capture_slot_change;
  elsif capture_mode='A' then alter table public.training_slots enable always trigger trg_training_capture_slot_change;
  elsif capture_mode='R' then alter table public.training_slots enable replica trigger trg_training_capture_slot_change; end if;
  update public.training_bookings set course_id=p_target_course_id where id=any(bookings);
  update public.training_courses set is_active=false,updated_at=now() where id=p_source_course_id;
  return jsonb_build_object('success',true,'source_course_id',p_source_course_id,'target_course_id',p_target_course_id,
    'moved_slots',cardinality(slots),'moved_bookings',cardinality(bookings),'archived',true,'copied_source_message',copied);
end;
$$;
revoke all on function public.training_admin_merge_duplicate_course(text,uuid,uuid) from public;
grant execute on function public.training_admin_merge_duplicate_course(text,uuid,uuid) to anon,authenticated;

-- Stale administration tabs cannot reactivate an archived source or create new links to it.
create or replace function public.training_protect_merged_course()
returns trigger language plpgsql security definer set search_path='' as $$
declare course_id uuid;
begin
  if tg_table_name='training_courses' then
    if new.is_active then course_id:=new.id; else return new; end if;
  else course_id:=new.course_id;
  end if;
  if exists(select 1 from public.training_course_merges m where m.source_course_id=course_id) then
    raise exception 'Este curso foi unificado. Atualize a página e utilize o curso mantido.';
  end if;
  return new;
end;
$$;
revoke all on function public.training_protect_merged_course() from public,anon,authenticated;
create or replace trigger training_course_preserve_merge_archive before update of is_active on public.training_courses for each row execute function public.training_protect_merged_course();
create or replace trigger training_slot_block_merged_course before insert or update of course_id on public.training_slots for each row execute function public.training_protect_merged_course();
create or replace trigger training_booking_block_merged_course before insert or update of course_id on public.training_bookings for each row execute function public.training_protect_merged_course();
create or replace trigger training_exam_batch_block_merged_course before insert or update of course_id on public.training_exam_batches for each row execute function public.training_protect_merged_course();
create or replace trigger training_sondagem_bank_block_merged_course before insert or update of course_id on public.training_sondagem_banks for each row execute function public.training_protect_merged_course();
create or replace trigger training_sondagem_draft_block_merged_course before insert or update of course_id on public.training_sondagem_drafts for each row execute function public.training_protect_merged_course();
create or replace function public.training_client_catalog_data(p_include_inactive boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('clients',coalesce(jsonb_agg(
    jsonb_build_object('id',cl.id,'name',cl.name,'slug',cl.slug,'logo_path',cl.logo_path,
      'is_active',cl.is_active,'courses',(
        select coalesce(jsonb_agg(jsonb_build_object(
          'id',c.id,'name',c.name,'slug',c.slug,'description',coalesce(c.description,''),
          'merged_into_course_id',(select x.target_course_id from public.training_course_merges x where x.source_course_id=c.id),
          'alias_course_ids',coalesce((select jsonb_agg(x.source_course_id order by x.merged_at,x.source_course_id) from public.training_course_merges x where x.target_course_id=c.id),'[]'::jsonb),
          'default_duration_minutes',c.default_duration_minutes,
          'exam_duration_minutes',c.exam_duration_minutes,'is_active',c.is_active
        ) order by c.is_active desc,c.name,c.id),'[]'::jsonb)
        from public.training_course_clients m join public.training_courses c on c.id=m.course_id
        where m.client_id=cl.id and (p_include_inactive or c.is_active)
      )) order by cl.is_active desc,cl.name,cl.id),'[]'::jsonb))
  from public.training_clients cl where p_include_inactive or cl.is_active;
$$;

notify pgrst,'reload schema';
