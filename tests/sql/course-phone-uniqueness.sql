begin;
set local lock_timeout='2s';
set local statement_timeout='20s';
create temporary table duplicate_phone_before(table_name text primary key,fingerprint text) on commit drop;
do $$
declare t text; fp text;
begin
  foreach t in array array['training_admin_users','training_bookings','training_courses','training_slots','training_exam_batches','training_exam_students','training_exam_questions','training_exam_answers','training_exam_student_questions','training_course_clients','training_course_phone_scopes','training_course_phone_claims'] loop
    if to_regclass('public.'||t) is null then continue; end if;
    execute format('select md5(coalesce(string_agg(row_to_json(t)::text,''|'' order by row_to_json(t)::text),'''')) from public.%I t',t) into fp;
    insert into duplicate_phone_before values(t,fp);
  end loop;
end;
$$;
create temporary table duplicate_phone_checks(check_name text,passed boolean) on commit drop;
do $$
declare
  a uuid:=extensions.gen_random_uuid(); b uuid:=extensions.gen_random_uuid();
  a1 uuid:=extensions.gen_random_uuid(); a2 uuid:=extensions.gen_random_uuid(); b1 uuid:=extensions.gen_random_uuid();
  booking_a uuid:=extensions.gen_random_uuid(); booking_b uuid:=extensions.gen_random_uuid(); other_a uuid:=extensions.gen_random_uuid(); replacement uuid:=extensions.gen_random_uuid();
  phone_a text:='61999990001'; phone_other text:='61999990002'; k text;
  result jsonb; before_row jsonb; after_row jsonb; failed boolean; historical uuid;
  lecom_a uuid; lecom_b uuid; lecom_slot_a uuid:=extensions.gen_random_uuid(); lecom_slot_b uuid:=extensions.gen_random_uuid();
  lecom_booking uuid:=extensions.gen_random_uuid(); lecom_replacement uuid:=extensions.gen_random_uuid();
  lecom_phone text; lecom_old_phone text; lecom_scope uuid; candidate integer:=1; history_count integer;
  test_session text:='duplicate-test-'||extensions.gen_random_uuid()::text; user_id uuid;
begin
  assert public.training_booking_phone_key('+55 (61) 99999-0001')=public.training_booking_phone_key(phone_a);
  assert public.training_booking_phone_key('005561999990001')=public.training_booking_phone_key(phone_a);
  assert public.training_booking_phone_key('55 99999-0001')='5555999990001', 'National DDD55 must retain its DDD';
  assert public.training_booking_phone_key('1234-5678')=public.training_booking_phone_key('12 345 678');
  assert public.training_booking_phone_key('') is null;
  insert into duplicate_phone_checks values('canonical_brazilian_and_malformed_digits',true);
  assert not has_table_privilege('anon','public.training_course_phone_claims','SELECT');
  assert not has_table_privilege('authenticated','public.training_course_phone_claims','SELECT');
  assert not has_function_privilege('anon','public.training_enforce_course_phone()','EXECUTE');
  assert not has_table_privilege('anon','public.training_course_phone_scopes','SELECT');
  assert not has_function_privilege('authenticated','public.training_course_phone_scope(uuid)','EXECUTE');
  insert into duplicate_phone_checks values('private_claims_and_trigger_function',true);
  insert into public.training_courses(id,name,slug,description,default_duration_minutes,exam_duration_minutes,is_active)
    values(a,'Duplicate phone test A','duplicate-phone-test-'||a,'Disposable rollback fixture',120,15,true),
          (b,'Duplicate phone test B','duplicate-phone-test-'||b,'Disposable rollback fixture',120,15,true);
  insert into public.training_slots(id,course_id,slot_date,slot_time,capacity,is_open)
    values(a1,a,'2099-12-07','10:00',20,true),(a2,a,'2099-12-07','11:00',20,true),(b1,b,'2099-12-07','12:00',20,true);
  insert into public.training_bookings(id,course_id,slot_id,slot_date,slot_time,name,email,phone,role,store,city)
    values(booking_a,a,a1,'2099-12-07','10:00','Synthetic participant A','synthetic-a@example.invalid',phone_a,'Vendedor','Loja teste','Brasília');
  failed:=false;
  begin
    insert into public.training_bookings(course_id,slot_id,slot_date,slot_time,name,email,phone,role,store,city)
    values(a,a2,'2099-12-07','11:00','Synthetic duplicate','synthetic-duplicate@example.invalid','+55 (61) 99999-0001','Vendedor','Outra loja','Brasília');
  exception when raise_exception then
    assert sqlerrm='Usuário já agendado para este curso.';failed:=true;
  end;
  assert failed,'Different turma same course must reject the phone';
  assert (select active_count=1 from public.training_course_phone_claims where course_id=a and phone_key=public.training_booking_phone_key(phone_a));
  result:=public.training_create_booking_by_slot(a2,'Synthetic public duplicate','synthetic-public@example.invalid','+55 (61) 99999-0001','Vendedor','Outra loja','Brasília');
  assert result->>'code'='already_registered_course_phone';
  assert result->>'message'='Usuário já agendado para este curso.';
  assert (result->>'success')::boolean=false;
  insert into duplicate_phone_checks values('same_course_different_turma_and_public_exact_message',true);
  insert into public.training_bookings(id,course_id,slot_id,slot_date,slot_time,name,email,phone,role,store,city)
    values(booking_b,b,b1,'2099-12-07','12:00','Synthetic participant B','synthetic-b@example.invalid','+55 (61) 99999-0001','Vendedor','Loja teste','Brasília'),
          (other_a,a,a2,'2099-12-07','11:00','Synthetic other phone','synthetic-other@example.invalid',phone_other,'Vendedor','Loja teste','Brasília');
  assert (select count(*)=2 from public.training_course_phone_claims where phone_key=public.training_booking_phone_key(phone_a) and course_id in(a,b));
  insert into duplicate_phone_checks values('same_phone_different_courses_allowed',true);
  select to_jsonb(t) into before_row from public.training_bookings t where id=other_a;
  failed:=false;
  begin update public.training_bookings set phone='+55 (61) 99999-0001',participant_phone='+55 (61) 99999-0001' where id=other_a;
  exception when raise_exception then assert sqlerrm='Usuário já agendado para este curso.';failed:=true;end;
  assert failed;
  select to_jsonb(t) into after_row from public.training_bookings t where id=other_a;
  assert before_row=after_row,'Rejected edit must preserve full booking row';
  assert (select active_count=1 from public.training_course_phone_claims where course_id=a and phone_key=public.training_booking_phone_key(phone_other));
  failed:=false;
  begin update public.training_bookings set course_id=a,slot_id=a2,slot_time='11:00' where id=booking_b;
  exception when raise_exception then assert sqlerrm='Usuário já agendado para este curso.';failed:=true;end;
  assert failed;
  assert (select course_id=b from public.training_bookings where id=booking_b);
  insert into duplicate_phone_checks values('phone_or_course_change_is_atomic',true);
  select id into user_id from public.training_admin_users where is_active order by created_at limit 1;
  insert into public.training_admin_sessions(token,user_id,expires_at) values(test_session,user_id,now()+interval '1 minute');
  failed:=false;
  begin perform public.training_admin_update_booking(test_session,other_a::text,'Synthetic other phone','synthetic-other@example.invalid','+55 (61) 99999-0001','Vendedor','Loja teste','Brasília',null,null);
  exception when raise_exception then assert sqlerrm='Usuário já agendado para este curso.';failed:=true;end;
  assert failed;
  select to_jsonb(t) into after_row from public.training_bookings t where id=other_a;
  assert before_row=after_row;
  insert into duplicate_phone_checks values('existing_admin_edit_route_is_protected',true);
  update public.training_bookings set phone='+55 (61) 99999-0001',participant_phone='+55 (61) 99999-0001',slot_id=a2,slot_time='11:00' where id=booking_a;
  assert (select active_count=1 from public.training_course_phone_claims where course_id=a and phone_key=public.training_booking_phone_key(phone_a));
  select t.id into historical from public.training_bookings t
    join public.training_course_phone_claims c on c.course_id=t.course_id and c.phone_key=public.training_booking_phone_key(coalesce(nullif(btrim(t.phone),''),t.participant_phone))
    where t.cancelled_at is null and c.active_count>1 limit 1;
  if historical is not null then
    select to_jsonb(t) into before_row from public.training_bookings t where id=historical;
    update public.training_bookings set name=name,phone=phone,role=role where id=historical;
    select to_jsonb(t) into after_row from public.training_bookings t where id=historical;
    assert before_row=after_row;
  end if;
  insert into duplicate_phone_checks values('formatting_turma_and_historical_unrelated_updates_preserved',true);
  perform public.training_admin_cancel_booking(test_session,booking_a::text);
  assert (select active_count=0 from public.training_course_phone_claims where course_id=a and phone_key=public.training_booking_phone_key(phone_a));
  insert into public.training_bookings(id,course_id,slot_id,slot_date,slot_time,name,email,phone,role,store,city)
    values(replacement,a,a1,'2099-12-07','10:00','Synthetic replacement','synthetic-replacement@example.invalid',phone_a,'Vendedor','Loja teste','Brasília');
  failed:=false;
  begin update public.training_bookings set cancelled_at=null where id=booking_a;
  exception when raise_exception then assert sqlerrm='Usuário já agendado para este curso.';failed:=true;end;
  assert failed;
  update public.training_bookings set cancelled_at=now() where id=replacement;
  update public.training_bookings set cancelled_at=null where id=booking_a;
  assert (select active_count=1 from public.training_course_phone_claims where course_id=a and phone_key=public.training_booking_phone_key(phone_a));
  insert into duplicate_phone_checks values('cancellation_releases_and_reactivation_rechecks_phone',true);
  failed:=false;
  begin
    insert into public.training_bookings(course_id,slot_id,slot_date,slot_time,name,email,phone,role,store,city)
    values(a,a1,'2099-12-07','10:00','Synthetic multi one','synthetic-multi-one@example.invalid','61999990003','Vendedor','Loja teste','Brasília'),
          (a,a2,'2099-12-07','11:00','Synthetic multi two','synthetic-multi-two@example.invalid','+55 (61) 99999-0003','Vendedor','Loja teste','Brasília');
  exception when raise_exception then assert sqlerrm='Usuário já agendado para este curso.';failed:=true;end;
  assert failed;
  assert not exists(select 1 from public.training_bookings where course_id=a and phone like '%0003%');
  assert not exists(select 1 from public.training_course_phone_claims where course_id=a and phone_key=public.training_booking_phone_key('61999990003'));
  insert into duplicate_phone_checks values('single_command_duplicate_is_atomic',true);
  -- The two existing LECOM records intentionally remain two rows, but share a phone scope.
  select c.id into lecom_a from public.training_courses c
    join public.training_course_clients cc on cc.course_id=c.id join public.training_clients cl on cl.id=cc.client_id
    where cl.slug='grupo-jorlan' and c.name='Novo Processo de Pesquisas Veiculares – LECOM'
    order by c.created_at,c.id limit 1;
  select c.id into lecom_b from public.training_courses c
    join public.training_course_clients cc on cc.course_id=c.id join public.training_clients cl on cl.id=cc.client_id
    where cl.slug='grupo-jorlan' and c.name='Novo Processo de Pesquisas Veiculares – LECOM' and c.id<>lecom_a
    order by c.created_at,c.id limit 1;
  assert lecom_a is not null and lecom_b is not null;
  lecom_scope:=public.training_course_phone_scope(lecom_a);
  assert lecom_scope=lecom_a and public.training_course_phone_scope(lecom_b)=lecom_scope;
  assert public.training_course_phone_scope(a)=a and public.training_course_phone_scope(b)=b, 'Future courses remain independent by default';
  insert into duplicate_phone_checks values('preserved_lecom_records_share_only_phone_scope',true);
  loop
    lecom_phone:='6190000'||lpad(candidate::text,4,'0');
    exit when not exists(select 1 from public.training_course_phone_claims where course_id=lecom_scope and phone_key=public.training_booking_phone_key(lecom_phone));
    candidate:=candidate+1;assert candidate<9999;
  end loop;
  insert into public.training_slots(id,course_id,slot_date,slot_time,capacity,is_open)
    values(lecom_slot_a,lecom_a,'2099-12-07','13:00',20,true),(lecom_slot_b,lecom_b,'2099-12-07','14:00',20,true);
  insert into public.training_bookings(id,course_id,slot_id,slot_date,slot_time,name,email,phone,role,store,city)
    values(lecom_booking,lecom_a,lecom_slot_a,'2099-12-07','13:00','Synthetic LECOM first','synthetic-lecom-first@example.invalid',lecom_phone,'Vendedor','Loja teste','Brasília');
  result:=public.training_create_booking_by_slot(lecom_slot_b,'Synthetic LECOM duplicate','synthetic-lecom-dup@example.invalid','+55 '||lecom_phone,'Vendedor','Loja teste','Brasília');
  assert result->>'code'='already_registered_course_phone' and result->>'message'='Usuário já agendado para este curso.';
  failed:=false;
  begin
    insert into public.training_bookings(course_id,slot_id,slot_date,slot_time,name,email,phone,role,store,city)
    values(lecom_b,lecom_slot_b,'2099-12-07','14:00','Synthetic LECOM raw duplicate','synthetic-lecom-raw@example.invalid','+55 '||lecom_phone,'Vendedor','Loja teste','Brasília');
  exception when raise_exception then assert sqlerrm='Usuário já agendado para este curso.';failed:=true;end;
  assert failed;
  insert into duplicate_phone_checks values('cross_lecom_record_phone_block_public_and_raw',true);
  update public.training_bookings set course_id=lecom_b,slot_id=lecom_slot_b,slot_time='14:00',phone='+55 '||lecom_phone where id=lecom_booking;
  assert (select active_count=1 from public.training_course_phone_claims where course_id=lecom_scope and phone_key=public.training_booking_phone_key(lecom_phone));
  insert into public.training_bookings(course_id,slot_id,slot_date,slot_time,name,email,phone,role,store,city)
    values(a,a1,'2099-12-07','10:00','Synthetic unrelated course','synthetic-unrelated@example.invalid',lecom_phone,'Vendedor','Loja teste','Brasília');
  insert into duplicate_phone_checks values('same_scope_transfer_allowed_and_unrelated_course_independent',true);
  -- Use an existing cross-record historical duplicate in a nested rollback subtransaction.
  select t.id,t.phone into historical,lecom_old_phone from public.training_bookings t
    where t.course_id in(lecom_a,lecom_b) and t.cancelled_at is null
    and (select count(distinct other.course_id) from public.training_bookings other
         where other.course_id in(lecom_a,lecom_b) and other.cancelled_at is null
         and public.training_booking_phone_key(other.phone)=public.training_booking_phone_key(t.phone))>1
    limit 1;
  assert historical is not null,'Expected historical cross-LECOM duplicate fixture';
  select to_jsonb(t) into before_row from public.training_bookings t where id=historical;
  select active_count into history_count from public.training_course_phone_claims
    where course_id=lecom_scope and phone_key=public.training_booking_phone_key(lecom_old_phone);
  begin
    update public.training_bookings set cancelled_at=now() where id=historical;
    assert (select active_count=history_count-1 from public.training_course_phone_claims where course_id=lecom_scope and phone_key=public.training_booking_phone_key(lecom_old_phone));
    result:=public.training_create_booking_by_slot(lecom_slot_b,'Synthetic still blocked','synthetic-stillblocked@example.invalid',lecom_old_phone,'Vendedor','Loja teste','Brasília');
    assert result->>'code'='already_registered_course_phone';
    raise exception 'Rollback historical fixture' using errcode='ZX001';
  exception when sqlstate 'ZX001' then null;
  end;
  select to_jsonb(t) into after_row from public.training_bookings t where id=historical;assert before_row=after_row;
  assert (select active_count=history_count from public.training_course_phone_claims where course_id=lecom_scope and phone_key=public.training_booking_phone_key(lecom_old_phone));
  insert into duplicate_phone_checks values('cancelling_one_historical_alias_still_blocks_while_another_active',true);
  delete from public.training_bookings where id=lecom_booking;
  delete from public.training_slots where id in(lecom_slot_a,lecom_slot_b);
  delete from public.training_course_phone_claims where course_id=lecom_scope and phone_key=public.training_booking_phone_key(lecom_phone);
  delete from public.training_bookings where course_id in(a,b);
  assert not exists(select 1 from public.training_course_phone_claims where course_id in(a,b) and active_count<>0);
  delete from public.training_slots where id in(a1,a2,b1);
  if to_regclass('public.training_course_clients') is not null then
    delete from public.training_course_clients where course_id in(a,b);
  end if;
  delete from public.training_course_phone_scopes where course_id in(a,b);
  delete from public.training_courses where id in(a,b);
  delete from public.training_admin_sessions where token=test_session;
end;
$$;
do $$
declare t text; fp text; old_fp text;
begin
  for t,old_fp in select table_name,fingerprint from duplicate_phone_before loop
    execute format('select md5(coalesce(string_agg(row_to_json(t)::text,''|'' order by row_to_json(t)::text),'''')) from public.%I t',t) into fp;
    assert fp=old_fp,'Original data changed in '||t;
  end loop;
  insert into duplicate_phone_checks values('all_original_table_hashes_unchanged',true);
end;
$$;
select * from duplicate_phone_checks order by check_name;
rollback;
