-- Custom campaigns are immutable: a new text gets a new UUID and separate send history.
create table if not exists public.training_whatsapp_campaigns (
  id uuid primary key default gen_random_uuid(),
  slot_id uuid not null references public.training_slots(id),
  title text not null check(length(btrim(title)) between 1 and 200),
  template text not null check(length(btrim(template)) between 1 and 10000),
  created_by uuid not null references public.training_admin_users(id),
  created_at timestamptz not null default now()
);
create index if not exists training_whatsapp_campaigns_slot_created on public.training_whatsapp_campaigns(slot_id,created_at desc);
create table if not exists public.training_whatsapp_campaign_attachments (
  campaign_id uuid primary key references public.training_whatsapp_campaigns(id),
  storage_path text not null unique,
  filename text not null,
  mime_type text not null,
  size_bytes bigint not null check(size_bytes between 1 and 10485760),
  created_by uuid not null references public.training_admin_users(id),
  created_at timestamptz not null default now()
);
alter table public.training_whatsapp_campaigns enable row level security;
alter table public.training_whatsapp_campaign_attachments enable row level security;
revoke all on public.training_whatsapp_campaigns,public.training_whatsapp_campaign_attachments from public,anon,authenticated;
grant select on public.training_whatsapp_campaigns,public.training_whatsapp_campaign_attachments to service_role;

create or replace function public.training_whatsapp_campaign_json(p_campaign_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',c.id,'slot_id',c.slot_id,'title',c.title,'template',c.template,
    'message_kind','custom:'||c.id::text,'created_at',c.created_at,
    'attachment',(select jsonb_build_object('campaign_id',a.campaign_id,'storage_path',a.storage_path,
      'filename',a.filename,'mime_type',a.mime_type,'size_bytes',a.size_bytes,
      'public_url','https://knpcfkexhqpihpfrvpzg.supabase.co/storage/v1/object/public/training-message-attachments/'||a.storage_path)
      from public.training_whatsapp_campaign_attachments a where a.campaign_id=c.id))
  from public.training_whatsapp_campaigns c where c.id=p_campaign_id;
$$;
revoke all on function public.training_whatsapp_campaign_json(uuid) from public,anon,authenticated;
grant execute on function public.training_whatsapp_campaign_json(uuid) to service_role;

create or replace function public.training_admin_create_whatsapp_campaign(
  p_session_token text,p_slot_id uuid,p_title text,p_template text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare admin_id uuid; campaign_id uuid; message text; label text; placeholder text;
begin
  admin_id:=public.training_admin_require_session(p_session_token);
  if not exists(select 1 from public.training_slots where id=p_slot_id) then raise exception 'Turma não encontrada.'; end if;
  message:=btrim(coalesce(p_template,''));label:=btrim(coalesce(p_title,''));
  if length(message) not between 1 and 10000 then raise exception 'Escreva uma mensagem com até 10.000 caracteres.'; end if;
  if length(label)>200 then raise exception 'O título deve ter até 200 caracteres.'; end if;
  if label='' then label:='Mensagem personalizada - '||to_char(clock_timestamp() at time zone 'America/Sao_Paulo','DD/MM/YYYY HH24:MI'); end if;
  for placeholder in select m[1] from regexp_matches(message,'\{([^{}]+)\}','g') m loop
    if placeholder not in ('nome','curso','data','horario','link_reuniao') then raise exception 'Campo desconhecido na mensagem: {%}',placeholder; end if;
  end loop;
  insert into public.training_whatsapp_campaigns(slot_id,title,template,created_by)
    values(p_slot_id,label,message,admin_id) returning id into campaign_id;
  return public.training_whatsapp_campaign_json(campaign_id);
end;
$$;
revoke all on function public.training_admin_create_whatsapp_campaign(text,uuid,text,text) from public;
grant execute on function public.training_admin_create_whatsapp_campaign(text,uuid,text,text) to anon,authenticated;

create or replace function public.training_admin_list_whatsapp_campaigns(p_session_token text,p_slot_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform public.training_admin_require_session(p_session_token);
  if not exists(select 1 from public.training_slots where id=p_slot_id) then raise exception 'Turma não encontrada.'; end if;
  return (select coalesce(jsonb_agg(public.training_whatsapp_campaign_json(c.id) order by c.created_at desc,c.id),'[]'::jsonb)
    from public.training_whatsapp_campaigns c where c.slot_id=p_slot_id);
end;
$$;
revoke all on function public.training_admin_list_whatsapp_campaigns(text,uuid) from public;
grant execute on function public.training_admin_list_whatsapp_campaigns(text,uuid) to anon,authenticated;

-- Keep all existing receipts and their original primary key. Custom kinds refer to campaigns.
alter table public.training_whatsapp_dispatches drop constraint if exists training_whatsapp_dispatches_message_kind_check;
alter table public.training_whatsapp_dispatches add constraint training_whatsapp_dispatches_message_kind_check
  check(message_kind in ('orientation','presence','confirmation') or message_kind ~ '^custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');

create or replace function public.training_admin_mark_whatsapp_sent(
  p_session_token text,p_slot_id uuid,p_booking_id uuid,p_message_kind text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_admin_id uuid; v_campaign_id uuid; v_receipt public.training_whatsapp_dispatches;
begin
  v_admin_id:=public.training_admin_require_session(p_session_token);
  if p_message_kind is null then raise exception 'Tipo de mensagem inválido.'; end if;
  if p_message_kind not in ('orientation','presence','confirmation') then
    if p_message_kind !~ '^custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Tipo de mensagem inválido.'; end if;
    v_campaign_id:=substr(p_message_kind,8)::uuid;
    perform 1 from public.training_whatsapp_campaigns where id=v_campaign_id and slot_id=p_slot_id for update;
    if not found then raise exception 'Mensagem personalizada não encontrada nesta turma.'; end if;
  end if;
  perform 1 from public.training_bookings b
    where b.id=p_booking_id and b.slot_id=p_slot_id and b.cancelled_at is null for update;
  if not found then raise exception 'Inscrição ativa não encontrada nesta turma.'; end if;
  insert into public.training_whatsapp_dispatches(slot_id,booking_id,message_kind,marked_by)
    values(p_slot_id,p_booking_id,p_message_kind,v_admin_id)
    on conflict(slot_id,booking_id,message_kind) do update set sent_at=now(),marked_by=excluded.marked_by
    returning * into v_receipt;
  return jsonb_build_object('slot_id',v_receipt.slot_id,'booking_id',v_receipt.booking_id,'message_kind',v_receipt.message_kind,'sent_at',v_receipt.sent_at);
end;
$$;
revoke all on function public.training_admin_mark_whatsapp_sent(text,uuid,uuid,text) from public;
grant execute on function public.training_admin_mark_whatsapp_sent(text,uuid,uuid,text) to anon,authenticated;

-- Public links are deliberately unguessable; browser roles cannot upload, mutate or list
-- objects in this bucket. Only the authenticated Edge function uses the service role.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('training-message-attachments','training-message-attachments',true,10485760,array[
  'application/pdf','image/png','image/jpeg','image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain','text/csv','application/zip'
]) on conflict(id) do update set public=excluded.public,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
drop policy if exists training_message_attachments_server_only on storage.objects;
create policy training_message_attachments_server_only on storage.objects as restrictive
  for all to anon,authenticated
  using(bucket_id<>'training-message-attachments')
  with check(bucket_id<>'training-message-attachments');

create or replace function public.training_store_campaign_attachment(
  p_campaign_id uuid,p_slot_id uuid,p_storage_path text,p_filename text,
  p_mime_type text,p_size_bytes bigint,p_created_by uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare expected_mime text; extension text; attachment jsonb;
begin
  if not exists(select 1 from public.training_admin_users where id=p_created_by and is_active) then raise exception 'Administrador inválido para registrar o arquivo.'; end if;
  perform 1 from public.training_whatsapp_campaigns where id=p_campaign_id and slot_id=p_slot_id for update;
  if not found then raise exception 'Mensagem personalizada não encontrada nesta turma.'; end if;
  if exists(select 1 from public.training_whatsapp_campaign_attachments where campaign_id=p_campaign_id) then raise exception 'Esta mensagem já possui um arquivo. Crie outra mensagem para usar um arquivo diferente.'; end if;
  if exists(select 1 from public.training_whatsapp_dispatches where slot_id=p_slot_id and message_kind='custom:'||p_campaign_id::text) then
    raise exception 'Esta mensagem já teve envio registrado. Crie outra mensagem para adicionar um arquivo.';
  end if;
  if p_storage_path is null or p_storage_path !~ '^campaigns/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|png|jpg|jpeg|webp|docx|xlsx|pptx|txt|csv|zip)$'
    or split_part(p_storage_path,'/',2)<>p_campaign_id::text then raise exception 'Caminho de arquivo inválido para esta mensagem.'; end if;
  if p_filename is null or length(p_filename) not between 1 and 180 or p_filename ~ '[[:cntrl:]]'
    or position('/' in p_filename)>0 or position(chr(92) in p_filename)>0 then raise exception 'Nome de arquivo inválido.'; end if;
  if p_size_bytes is null or p_size_bytes not between 1 and 10485760 then raise exception 'O arquivo deve ter até 10 MB.'; end if;
  extension:=lower(substring(p_storage_path from '\.([a-z0-9]+)$'));
  expected_mime:=case extension
    when 'pdf' then 'application/pdf' when 'png' then 'image/png' when 'jpg' then 'image/jpeg' when 'jpeg' then 'image/jpeg'
    when 'webp' then 'image/webp' when 'docx' then 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    when 'xlsx' then 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    when 'pptx' then 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    when 'txt' then 'text/plain' when 'csv' then 'text/csv' when 'zip' then 'application/zip' end;
  if expected_mime is null or p_mime_type is distinct from expected_mime then raise exception 'Tipo de arquivo inválido.'; end if;
  if not exists(select 1 from storage.objects where bucket_id='training-message-attachments' and name=p_storage_path) then
    raise exception 'O upload do arquivo não foi localizado. Envie o arquivo novamente.';
  end if;
  insert into public.training_whatsapp_campaign_attachments(campaign_id,storage_path,filename,mime_type,size_bytes,created_by)
    values(p_campaign_id,p_storage_path,p_filename,p_mime_type,p_size_bytes,p_created_by);
  attachment:=public.training_whatsapp_campaign_json(p_campaign_id)->'attachment';
  return attachment;
end;
$$;
revoke all on function public.training_store_campaign_attachment(uuid,uuid,text,text,text,bigint,uuid) from public,anon,authenticated;
grant execute on function public.training_store_campaign_attachment(uuid,uuid,text,text,text,bigint,uuid) to service_role;
notify pgrst,'reload schema';
