begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
create temporary table custom_before(table_name text primary key,fingerprint text) on commit drop;
do $$ declare t text; fp text; begin
for t in select tablename from pg_tables where schemaname='public' and tablename like 'training_%' loop
 execute format('select md5(coalesce(string_agg(row_to_json(t)::text,''|'' order by row_to_json(t)::text),'''')) from public.%I t',t) into fp;
 insert into custom_before values(t,fp);
end loop;end $$;
create temporary table custom_checks(check_name text,passed boolean) on commit drop;
do $$
declare
 session_token text:='custom-test-'||extensions.gen_random_uuid()::text;
 admin_id uuid; slot_a uuid; slot_b uuid; booking_a uuid; campaign_a uuid; campaign_b uuid;
 data jsonb; failed boolean;
begin
 select id into admin_id from public.training_admin_users where is_active order by created_at limit 1;
 select slot_id,id into slot_a,booking_a from public.training_bookings where cancelled_at is null and slot_id is not null order by created_at desc limit 1;
 select id into slot_b from public.training_slots where id<>slot_a limit 1;
 assert admin_id is not null and booking_a is not null and slot_b is not null;
 insert into public.training_admin_sessions(token,user_id,expires_at) values(session_token,admin_id,now()+interval '2 minutes');
 assert not has_table_privilege('anon','public.training_whatsapp_campaigns','SELECT');
 assert not has_table_privilege('authenticated','public.training_whatsapp_campaign_attachments','INSERT');
 assert not has_function_privilege('anon','public.training_store_campaign_attachment(uuid,uuid,text,text,text,bigint,uuid)','EXECUTE');
 assert has_function_privilege('service_role','public.training_store_campaign_attachment(uuid,uuid,text,text,text,bigint,uuid)','EXECUTE');
 failed:=false;begin perform public.training_admin_create_whatsapp_campaign('invalid',slot_a,'Test','Mensagem teste');exception when others then failed:=true;end;assert failed;
 insert into custom_checks values('session_guards_and_private_campaigns',true);
 failed:=false;begin perform public.training_admin_create_whatsapp_campaign(session_token,slot_a,'Test','Campo {nao_existe}');exception when others then failed:=true;end;assert failed;
 failed:=false;begin perform public.training_admin_create_whatsapp_campaign(session_token,slot_a,'Test','');exception when others then failed:=true;end;assert failed;
 data:=public.training_admin_create_whatsapp_campaign(session_token,slot_a,'Synthetic mensagem A','Olá {nome}, curso {curso}, {data} às {horario}.');campaign_a:=(data->>'id')::uuid;
 data:=public.training_admin_create_whatsapp_campaign(session_token,slot_a,'Synthetic mensagem B','Material para {nome}.');campaign_b:=(data->>'id')::uuid;
 assert campaign_a<>campaign_b and data->>'message_kind'='custom:'||campaign_b::text;
 assert (select count(*)=2 from jsonb_array_elements(public.training_admin_list_whatsapp_campaigns(session_token,slot_a)) c where c->>'id' in(campaign_a::text,campaign_b::text));
 assert not exists(select 1 from jsonb_array_elements(public.training_admin_list_whatsapp_campaigns(session_token,slot_b)) c where c->>'id'=campaign_a::text);
 insert into custom_checks values('distinct_immutable_messages_and_slot_scoped_listing',true);
 failed:=false;begin perform public.training_admin_mark_whatsapp_sent(session_token,slot_b,booking_a,'custom:'||campaign_a::text);exception when others then failed:=true;end;assert failed;
 failed:=false;begin perform public.training_admin_mark_whatsapp_sent(session_token,slot_a,booking_a,'custom:'||extensions.gen_random_uuid()::text);exception when others then failed:=true;end;assert failed;
 data:=public.training_admin_mark_whatsapp_sent(session_token,slot_a,booking_a,'custom:'||campaign_a::text);
 assert data->>'message_kind'='custom:'||campaign_a::text;
 assert exists(select 1 from public.training_whatsapp_dispatches where slot_id=slot_a and booking_id=booking_a and message_kind='custom:'||campaign_a::text);
 assert not exists(select 1 from public.training_whatsapp_dispatches where slot_id=slot_a and booking_id=booking_a and message_kind='custom:'||campaign_b::text);
 insert into custom_checks values('explicit_marks_isolated_per_message_and_slot',true);
 failed:=false;begin perform public.training_store_campaign_attachment(campaign_a,slot_a,'bad','test.pdf','application/pdf',8,admin_id);exception when others then assert sqlerrm like 'Esta mensagem já teve envio%';failed:=true;end;assert failed;
 failed:=false;begin perform public.training_store_campaign_attachment(campaign_b,slot_a,'../escape.pdf','test.pdf','application/pdf',8,admin_id);exception when others then assert sqlerrm like 'Caminho de arquivo inválido%';failed:=true;end;assert failed;
 failed:=false;begin perform public.training_store_campaign_attachment(campaign_b,slot_a,'campaigns/'||campaign_b::text||'/'||extensions.gen_random_uuid()::text||'.pdf','test.pdf','text/html',8,admin_id);exception when others then assert sqlerrm='Tipo de arquivo inválido.';failed:=true;end;assert failed;
 failed:=false;begin perform public.training_store_campaign_attachment(campaign_b,slot_a,'campaigns/'||campaign_b::text||'/'||extensions.gen_random_uuid()::text||'.pdf','test.pdf','application/pdf',8,admin_id);exception when others then assert sqlerrm like 'O upload do arquivo não foi localizado%';failed:=true;end;assert failed;
 insert into custom_checks values('attachments_require_valid_path_type_uploaded_object_and_no_prior_send',true);
 assert (select public and file_size_limit=10485760 from storage.buckets where id='training-message-attachments');
 assert exists(select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='training_message_attachments_server_only' and permissive='RESTRICTIVE');
 insert into custom_checks values('public_links_with_server_only_uploads',true);
 delete from public.training_whatsapp_dispatches where slot_id=slot_a and booking_id=booking_a and message_kind='custom:'||campaign_a::text;
 delete from public.training_whatsapp_campaigns where id in(campaign_a,campaign_b);
 delete from public.training_admin_sessions where token=session_token;
end $$;
do $$ declare r record; fp text; begin
for r in select * from custom_before loop
 execute format('select md5(coalesce(string_agg(row_to_json(t)::text,''|'' order by row_to_json(t)::text),'''')) from public.%I t',r.table_name) into fp;
 assert fp=r.fingerprint,'Original table changed: '||r.table_name;
end loop;insert into custom_checks values('all_existing_users_bookings_messages_and_receipts_unchanged',true);end $$;
select * from custom_checks order by check_name;
rollback;
