begin;
set local lock_timeout='2s';
set local statement_timeout='20s';
do $$
declare
  public_data jsonb; admin_data jsonb; v_user uuid; v_token text:='catalog-test-'||gen_random_uuid()::text;
  v_course uuid:=gen_random_uuid(); v_client uuid; v_failed boolean:=false;
begin
  assert not has_table_privilege('anon','public.training_clients','SELECT');
  assert not has_table_privilege('anon','public.training_course_clients','SELECT');
  assert not has_function_privilege('anon','public.training_client_catalog_data(boolean)','EXECUTE');
  public_data:=public.training_get_client_catalog();
  select id into strict v_client from public.training_clients where slug='grupo-jorlan';
  assert exists(select 1 from jsonb_array_elements(public_data->'clients') cl where cl->>'id'=v_client::text and cl->>'name'='Grupo Jorlan');
  assert not exists(select 1 from public.training_courses c where not exists(select 1 from public.training_course_clients m where m.course_id=c.id));
  assert not exists(select 1 from jsonb_array_elements(public_data->'clients') cl cross join lateral jsonb_array_elements(cl->'courses') c where (c->>'is_active')::boolean=false);
  select id into strict v_user from public.training_admin_users where is_active order by created_at limit 1;
  insert into public.training_admin_sessions(token,user_id,expires_at) values(v_token,v_user,now()+interval '1 minute');
  insert into public.training_courses(id,name,slug,is_active) values(v_course,'Inactive catalog fixture','test-catalog-'||v_course::text,false);
  assert exists(select 1 from public.training_course_clients where course_id=v_course and client_id=v_client), 'New course must automatically belong to default client';
  admin_data:=public.training_admin_get_client_catalog(v_token);
  assert exists(select 1 from jsonb_array_elements(admin_data->'clients') cl cross join lateral jsonb_array_elements(cl->'courses') c where c->>'id'=v_course::text), 'Administrator must see inactive courses';
  public_data:=public.training_get_client_catalog();
  assert not exists(select 1 from jsonb_array_elements(public_data->'clients') cl cross join lateral jsonb_array_elements(cl->'courses') c where c->>'id'=v_course::text), 'Public catalog must hide inactive courses';
  begin perform public.training_admin_get_client_catalog('invalid');
  exception when others then v_failed:=true; end;
  assert v_failed,'Administrative catalog must require a session';
end $$;
select 'passed: client hierarchy, automatic new-course assignment, inactive-course visibility and access permissions' as checks;
rollback;
