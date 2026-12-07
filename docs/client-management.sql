-- Add client editing and atomic client/course/message assignment.
-- Existing clients, course IDs, links, users and histories are not modified by this migration.
create or replace function public.training_admin_save_client(
  p_session_token text,p_client_id uuid,p_name text,p_is_active boolean
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_client public.training_clients; v_name text; v_name_key text;
  v_base_slug text; v_slug text;
begin
  perform public.training_admin_require_session(p_session_token);
  v_name:=btrim(coalesce(p_name,''));
  if length(v_name) not between 2 and 160 then raise exception 'Informe o nome do cliente com 2 a 160 caracteres.'; end if;
  if p_is_active is null then raise exception 'Informe se o cliente está ativo ou inativo.'; end if;
  v_name_key:=lower(regexp_replace(v_name,'\s+',' ','g'));
  perform pg_advisory_xact_lock(hashtextextended('training-client-name|'||v_name_key,511729));
  if p_client_id is not null then
    select * into v_client from public.training_clients where id=p_client_id for update;
    if not found then raise exception 'Cliente não encontrado.'; end if;
  end if;
  if exists(select 1 from public.training_clients c where lower(regexp_replace(btrim(c.name),'\s+',' ','g'))=v_name_key and c.id is distinct from p_client_id) then
    raise exception 'Já existe um cliente com este nome. Edite o cadastro existente.';
  end if;
  if p_client_id is null then
    v_base_slug:=lower(translate(v_name,'áàãâäéèêëíìîïóòõôöúùûüçñÁÀÃÂÄÉÈÊËÍÌÎÏÓÒÕÔÖÚÙÛÜÇÑ','aaaaaeeeeiiiiooooouuuucnAAAAAEEEEIIIIOOOOOUUUUCN'));
    v_base_slug:=regexp_replace(v_base_slug,'[^a-z0-9]+','-','g');
    v_base_slug:=coalesce(nullif(btrim(v_base_slug,'-'),''),'cliente');
    v_slug:=v_base_slug;
    while exists(select 1 from public.training_clients where slug=v_slug) loop
      v_slug:=v_base_slug||'-'||substr(extensions.gen_random_uuid()::text,1,8);
    end loop;
    insert into public.training_clients(name,slug,logo_path,is_active)
      values(v_name,v_slug,null,p_is_active) returning * into v_client;
  else
    -- URLs and existing logos remain stable when the name or active status is edited.
    update public.training_clients set name=v_name,is_active=p_is_active
      where id=p_client_id returning * into v_client;
  end if;
  return jsonb_build_object('success',true,'client',jsonb_build_object(
    'id',v_client.id,'name',v_client.name,'slug',v_client.slug,
    'logo_path',v_client.logo_path,'is_active',v_client.is_active));
end;
$$;
revoke all on function public.training_admin_save_client(text,uuid,text,boolean) from public;
grant execute on function public.training_admin_save_client(text,uuid,text,boolean) to anon,authenticated;

create or replace function public.training_admin_save_course_for_client(
  p_session_token text,p_client_id uuid,p_course_id uuid,p_name text,p_description text,
  p_default_duration_minutes integer,p_exam_duration_minutes integer,p_is_active boolean,
  p_whatsapp_template text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_client public.training_clients; v_current_client uuid; v_result jsonb; v_course_id uuid;
begin
  perform public.training_admin_require_session(p_session_token);
  if p_client_id is null then raise exception 'Selecione o cliente do curso.'; end if;
  select * into v_client from public.training_clients where id=p_client_id for share;
  if not found then raise exception 'Cliente não encontrado.'; end if;
  if p_course_id is not null then
    perform 1 from public.training_courses where id=p_course_id for update;
    if not found then raise exception 'Curso não encontrado.'; end if;
    select client_id into v_current_client from public.training_course_clients where course_id=p_course_id;
  end if;
  -- Keeping an existing inactive client is permitted; creating/reassigning a link requires
  -- an active client. No inactive client is silently replaced with Grupo Jorlan.
  if not v_client.is_active and (p_course_id is null or v_current_client is distinct from p_client_id) then
    raise exception 'Selecione um cliente ativo para cadastrar ou transferir o curso.';
  end if;
  if p_course_id is not null and v_current_client is distinct from p_client_id then
    if exists(select 1 from public.training_course_merges m where m.source_course_id=p_course_id or m.target_course_id=p_course_id)
      or public.training_course_phone_scope(p_course_id)<>p_course_id
      or exists(select 1 from public.training_course_phone_scopes s where s.phone_scope_course_id=p_course_id and s.course_id<>p_course_id) then
      raise exception 'Este curso compartilha histórico ou controle de inscrição com outro curso. Mantenha o cliente atual para preservar esses vínculos.';
    end if;
  end if;
  v_result:=public.training_admin_save_course_with_message(p_session_token,p_course_id,p_name,p_description,
    p_default_duration_minutes,p_exam_duration_minutes,p_is_active,p_whatsapp_template);
  v_course_id:=(v_result->'course'->>'id')::uuid;
  if v_course_id is null or coalesce((v_result->>'success')::boolean,false)=false then
    raise exception 'Não foi possível salvar o curso e seu cliente.';
  end if;
  -- The legacy insert trigger initially assigns Jorlan; replace that one new/default mapping
  -- in the same transaction. A failed course, message or link operation rolls back all three.
  insert into public.training_course_clients(course_id,client_id) values(v_course_id,p_client_id)
    on conflict(course_id) do update set client_id=excluded.client_id;
  return v_result||jsonb_build_object('course',(v_result->'course')||jsonb_build_object('client_id',p_client_id));
end;
$$;
revoke all on function public.training_admin_save_course_for_client(text,uuid,uuid,text,text,integer,integer,boolean,text) from public;
grant execute on function public.training_admin_save_course_for_client(text,uuid,uuid,text,text,integer,integer,boolean,text) to anon,authenticated;
notify pgrst,'reload schema';
