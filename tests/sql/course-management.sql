begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
create temporary table management_before(table_name text primary key,fingerprint text) on commit drop;
do $$
declare t text; fp text;
begin
  for t in select tablename from pg_tables where schemaname='public' and tablename like 'training_%' loop
    execute format('select md5(coalesce(string_agg(row_to_json(t)::text,''|'' order by row_to_json(t)::text),'''')) from public.%I t',t) into fp;
    insert into management_before values(t,fp);
  end loop;
end;
$$;
create temporary table management_checks(check_name text,passed boolean) on commit drop;
do $$
declare
  session_token text:='course-management-test-'||extensions.gen_random_uuid()::text;
  admin_id uuid; source_id uuid; target_id uuid; empty_id uuid:=extensions.gen_random_uuid();
  source_name text; source_message text; target_message text; source_slot_ids uuid[]; source_booking_ids uuid[];
  preview jsonb; result jsonb; before_slot jsonb; before_booking jsonb; before_target jsonb; failed boolean;
  row_id uuid; table_name text; fp text; prior_fp text; trigger_mode "char"; now_mode "char";
begin
  select id into admin_id from public.training_admin_users where is_active order by created_at limit 1;
  insert into public.training_admin_sessions(token,user_id,expires_at) values(session_token,admin_id,now()+interval '1 minute');
  failed:=false;
  begin perform public.training_admin_course_management_preview('invalid',empty_id);
  exception when others then failed:=true;end;assert failed;
  insert into management_checks values('session_required',true);
  insert into public.training_courses(id,name,slug,default_duration_minutes,exam_duration_minutes,is_active)
    values(empty_id,'Synthetic empty cleanup','synthetic-empty-'||empty_id,120,15,true);
  insert into public.training_course_messages(course_id,whatsapp_template) values(empty_id,'Synthetic {nome}');
  preview:=public.training_admin_course_management_preview(session_token,empty_id);
  assert (preview->>'can_delete')::boolean;
  result:=public.training_admin_delete_empty_course(session_token,empty_id);
  assert (result->>'success')::boolean;
  assert not exists(select 1 from public.training_courses where id=empty_id);
  assert not exists(select 1 from public.training_course_messages where course_id=empty_id);
  assert not exists(select 1 from public.training_course_clients where course_id=empty_id);
  assert not exists(select 1 from public.training_course_phone_scopes where course_id=empty_id);
  insert into management_checks values('empty_course_delete_removes_only_empty_metadata',true);
  select c.id,c.name into target_id,source_name from public.training_courses c
    join public.training_course_clients cc on cc.course_id=c.id join public.training_clients cl on cl.id=cc.client_id
    where cl.slug='grupo-jorlan' and c.name='Novo Processo de Pesquisas Veiculares – LECOM' order by c.created_at,c.id limit 1;
  select c.id into source_id from public.training_courses c
    join public.training_course_clients cc on cc.course_id=c.id join public.training_clients cl on cl.id=cc.client_id
    where cl.slug='grupo-jorlan' and c.name=source_name and c.id<>target_id order by c.created_at desc,c.id desc limit 1;
  assert source_id is not null and target_id is not null;
  preview:=public.training_admin_course_management_preview(session_token,source_id);
  assert not (preview->>'can_delete')::boolean;
  failed:=false;
  begin perform public.training_admin_delete_empty_course(session_token,source_id);
  exception when others then failed:=true;end;assert failed;
  assert exists(select 1 from jsonb_array_elements(preview->'targets') t where t->>'id'=target_id::text and (t->>'can_merge')::boolean);
  insert into management_checks values('busy_course_delete_blocked_and_duplicate_target_previewed',true);
  select array_agg(id order by id) into source_slot_ids from public.training_slots where course_id=source_id;
  select array_agg(id order by id) into source_booking_ids from public.training_bookings where course_id=source_id;
  select whatsapp_template into source_message from public.training_course_messages where course_id=source_id;
  select whatsapp_template into target_message from public.training_course_messages where course_id=target_id;
  select to_jsonb(c) into before_target from public.training_courses c where id=target_id;
  select tgenabled into trigger_mode from pg_trigger where tgrelid='public.training_slots'::regclass and tgname='trg_training_capture_slot_change';
  create temporary table merge_slot_before on commit drop as select id,to_jsonb(s)-'course_id' as value from public.training_slots s where id=any(source_slot_ids);
  create temporary table merge_booking_before on commit drop as select id,to_jsonb(b)-'course_id' as value from public.training_bookings b where id=any(source_booking_ids);
  begin
    result:=public.training_admin_merge_duplicate_course(session_token,source_id,target_id);
    assert (result->>'success')::boolean and (result->>'archived')::boolean;
    assert (result->>'moved_slots')::integer=cardinality(source_slot_ids);
    assert (result->>'moved_bookings')::integer=cardinality(source_booking_ids);
    assert not exists(select 1 from public.training_slots s join merge_slot_before b on b.id=s.id where s.course_id<>target_id or to_jsonb(s)-'course_id'<>b.value);
    assert not exists(select 1 from public.training_bookings s join merge_booking_before b on b.id=s.id where s.course_id<>target_id or to_jsonb(s)-'course_id'<>b.value);
    assert (select not is_active and name=source_name from public.training_courses where id=source_id);
    assert before_target=(select to_jsonb(c) from public.training_courses c where id=target_id);
    assert exists(select 1 from public.training_course_merges m where m.source_course_id=source_id and m.target_course_id=target_id and m.slot_ids=source_slot_ids and m.booking_ids=source_booking_ids);
    if nullif(btrim(source_message),'') is not null and nullif(btrim(target_message),'') is null then
      assert (select whatsapp_template=source_message from public.training_course_messages where course_id=target_id);
      assert (result->>'copied_source_message')::boolean;
    else assert coalesce((select whatsapp_template from public.training_course_messages where course_id=target_id),'')=coalesce(target_message,'');end if;
    assert coalesce((select whatsapp_template from public.training_course_messages where course_id=source_id),'')=coalesce(source_message,'');
    select tgenabled into now_mode from pg_trigger where tgrelid='public.training_slots'::regclass and tgname='trg_training_capture_slot_change';assert now_mode=trigger_mode;
    for table_name,prior_fp in select b.table_name,b.fingerprint from management_before b where b.table_name not in ('training_courses','training_slots','training_bookings','training_course_messages','training_course_merges','training_admin_sessions') loop
      execute format('select md5(coalesce(string_agg(row_to_json(t)::text,''|'' order by row_to_json(t)::text),'''')) from public.%I t',table_name) into fp;
      assert fp=prior_fp,'Unexpected change while merging: '||table_name;
    end loop;
    failed:=false;
    begin update public.training_courses set is_active=true where id=source_id;
    exception when others then failed:=true;end;assert failed;
    failed:=false;
    begin insert into public.training_slots(course_id,slot_date,slot_time,capacity,is_open) values(source_id,'2099-12-07','16:00',20,true);
    exception when others then failed:=true;end;assert failed;
    preview:=public.training_admin_get_client_catalog(session_token);
    assert exists(select 1 from jsonb_array_elements(preview->'clients') cl cross join jsonb_array_elements(cl->'courses') c where c->>'id'=source_id::text and c->>'merged_into_course_id'=target_id::text);
    assert exists(select 1 from jsonb_array_elements(preview->'clients') cl cross join jsonb_array_elements(cl->'courses') c where c->>'id'=target_id::text and c->'alias_course_ids' @> jsonb_build_array(source_id));
    raise exception 'Rollback real duplicate merge test' using errcode='ZX002';
  exception when sqlstate 'ZX002' then null;
  end;
  insert into management_checks values('merge_reparents_ids_preserves_all_other_fields_and_audits',true),('message_copy_only_empty_target_source_retained',true),('merged_source_cannot_reactivate_or_receive_new_slots',true),('catalog_archive_and_deep_link_alias_metadata',true),('notification_trigger_restored_no_unrelated_history_changed',true);
  delete from public.training_admin_sessions where token=session_token;
end;
$$;
do $$
declare t text; fp text; prior_fp text;
begin
  for t,prior_fp in select table_name,fingerprint from management_before loop
    execute format('select md5(coalesce(string_agg(row_to_json(t)::text,''|'' order by row_to_json(t)::text),'''')) from public.%I t',t) into fp;
    assert fp=prior_fp,'Original table changed after fixture cleanup: '||t;
  end loop;
  insert into management_checks values('all_training_table_hashes_unchanged_after_rollback_fixture',true);
end;
$$;
select * from management_checks order by check_name;
rollback;
