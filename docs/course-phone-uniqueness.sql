-- Preserve all existing bookings, including historic duplicates.
-- Execute transactionally: the short lock closes the gap between seeding and enabling enforcement.
set local lock_timeout='3s';
set local statement_timeout='20s';
lock table public.training_bookings in share row exclusive mode;

create or replace function public.training_booking_phone_key(p_phone text)
returns text language sql immutable parallel safe set search_path='' as $$
  with digits as (select regexp_replace(coalesce(p_phone,''),'[^0-9]','','g') as value)
  select case
    when value='' then null
    when length(value) in (10,11) then '55'||value
    when left(value,4)='0055' and length(value) in (14,15) then substr(value,3)
    else value
  end from digits;
$$;
revoke all on function public.training_booking_phone_key(text) from public,anon,authenticated;
grant execute on function public.training_booking_phone_key(text) to service_role;

-- Keep course records separate while sharing only the phone-registration boundary.
-- Existing exact-name Jorlan LECOM records are one logical course for this rule.
create table if not exists public.training_course_phone_scopes (
  course_id uuid primary key references public.training_courses(id) on delete cascade,
  phone_scope_course_id uuid not null references public.training_courses(id)
);
alter table public.training_course_phone_scopes enable row level security;
revoke all on public.training_course_phone_scopes from public,anon,authenticated;
with lecom as (
  select c.id,first_value(c.id) over(order by c.created_at,c.id) as canonical_id
  from public.training_courses c
  join public.training_course_clients cc on cc.course_id=c.id
  join public.training_clients cl on cl.id=cc.client_id
  where cl.slug='grupo-jorlan' and c.name='Novo Processo de Pesquisas Veiculares – LECOM'
)
insert into public.training_course_phone_scopes(course_id,phone_scope_course_id)
select c.id,coalesce(l.canonical_id,c.id) from public.training_courses c
left join lecom l on l.id=c.id
on conflict(course_id) do nothing;

create or replace function public.training_course_phone_scope(p_course_id uuid)
returns uuid language sql stable security definer set search_path='' as $$
  select coalesce((select s.phone_scope_course_id from public.training_course_phone_scopes s where s.course_id=p_course_id),p_course_id);
$$;
revoke all on function public.training_course_phone_scope(uuid) from public,anon,authenticated;
grant execute on function public.training_course_phone_scope(uuid) to service_role;

-- Future courses start independent. Renaming a course never silently merges/splits its scope.
create or replace function public.training_initialize_course_phone_scope()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.training_course_phone_scopes(course_id,phone_scope_course_id)
    values(new.id,new.id) on conflict(course_id) do nothing;
  return new;
end;
$$;
revoke all on function public.training_initialize_course_phone_scope() from public,anon,authenticated;
create or replace trigger training_course_phone_scope_default
  after insert on public.training_courses for each row
  execute function public.training_initialize_course_phone_scope();

-- The primary key serializes concurrent registrations even when no matching booking is visible
-- in the caller's original statement snapshot. Counts accommodate untouched historic duplicates.
create table if not exists public.training_course_phone_claims (
  course_id uuid not null references public.training_courses(id) on delete cascade,
  phone_key text not null,
  active_count integer not null check(active_count>=0),
  primary key(course_id,phone_key)
);
alter table public.training_course_phone_claims enable row level security;
revoke all on public.training_course_phone_claims from public,anon,authenticated;

insert into public.training_course_phone_claims(course_id,phone_key,active_count)
select course_id,phone_key,count(*)::integer
from (
  select public.training_course_phone_scope(b.course_id) as course_id,public.training_booking_phone_key(coalesce(nullif(btrim(b.phone),''),b.participant_phone)) as phone_key
  from public.training_bookings b where b.cancelled_at is null
) b where phone_key is not null group by course_id,phone_key
on conflict(course_id,phone_key) do nothing;

create or replace function public.training_enforce_course_phone()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  old_course uuid; new_course uuid; old_phone text; new_phone text;
  old_lock text; new_lock text; lock_key text; claimed integer;
begin
  if tg_op<>'INSERT' and old.cancelled_at is null then
    old_course:=public.training_course_phone_scope(old.course_id);
    old_phone:=public.training_booking_phone_key(coalesce(nullif(btrim(old.phone),''),old.participant_phone));
  end if;
  if tg_op<>'DELETE' and new.cancelled_at is null then
    new_course:=public.training_course_phone_scope(new.course_id);
    new_phone:=public.training_booking_phone_key(coalesce(nullif(btrim(new.phone),''),new.participant_phone));
  end if;
  -- Editing a name, attendance, manager, formatting or turma in the same course must remain
  -- possible on historical duplicates; only new membership is subject to the new rule.
  if old_course is not distinct from new_course and old_phone is not distinct from new_phone then
    if tg_op='DELETE' then return old; else return new; end if;
  end if;
  old_lock:=case when old_course is not null and old_phone is not null then old_course::text||'|'||old_phone end;
  new_lock:=case when new_course is not null and new_phone is not null then new_course::text||'|'||new_phone end;
  -- Stable ordering prevents reciprocal phone/course changes from taking claim locks in reverse order.
  for lock_key in select distinct value from unnest(array[old_lock,new_lock]) value where value is not null order by value loop
    perform pg_advisory_xact_lock(hashtextextended(lock_key,717113));
  end loop;
  if old_lock is not null then
    update public.training_course_phone_claims set active_count=active_count-1
    where course_id=old_course and phone_key=old_phone and active_count>0;
    if not found then raise exception 'Não foi possível validar a inscrição atual. Atualize a página e tente novamente.'; end if;
  end if;
  if new_lock is not null then
    insert into public.training_course_phone_claims(course_id,phone_key,active_count)
      values(new_course,new_phone,1)
      on conflict(course_id,phone_key) do update set active_count=1
      where public.training_course_phone_claims.active_count=0
      returning active_count into claimed;
    if not found then
      raise exception 'Usuário já agendado para este curso.'
        using errcode='P0001',detail='already_registered_course_phone';
    end if;
  end if;
  if tg_op='DELETE' then return old; else return new; end if;
end;
$$;
revoke all on function public.training_enforce_course_phone() from public,anon,authenticated;
create or replace trigger training_booking_course_phone_guard
before insert or update or delete on public.training_bookings
for each row execute function public.training_enforce_course_phone();

CREATE OR REPLACE FUNCTION public.training_create_booking_by_slot(p_slot_id uuid, p_name text, p_email text, p_phone text, p_role text, p_store text, p_city text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_slot public.training_slots;
  v_course public.training_courses;
  v_occupied integer;
  v_booking_id uuid;
  v_cancel_token text;
  v_attendance_token text;
  v_manager record;
  v_email text;
  v_phone_digits text;
  v_already_completed boolean := false;
  v_existing public.training_bookings;
begin
  if p_name is null or length(trim(p_name)) < 2 then
    return jsonb_build_object('success', false, 'message', 'Informe o nome completo.');
  end if;
  if p_email is null or position('@' in p_email) = 0 then
    return jsonb_build_object('success', false, 'message', 'Informe um e-mail válido.');
  end if;

  select * into v_slot
  from public.training_slots
  where id = p_slot_id
  limit 1;

  if not found then
    return jsonb_build_object('success', false, 'message', 'Turma não encontrada. Volte e escolha uma turma disponível.');
  end if;

  select * into v_course
  from public.training_courses
  where id = v_slot.course_id
  limit 1;

  -- Logical-course phone guard: protects other turmas and the two preserved Jorlan LECOM records.
  if exists (
    select 1 from public.training_course_phone_claims c
    where c.course_id=public.training_course_phone_scope(v_slot.course_id)
      and c.phone_key=public.training_booking_phone_key(p_phone)
      and c.active_count>0
  ) then
    return jsonb_build_object('success',false,'code','already_registered_course_phone',
      'message','Usuário já agendado para este curso.');
  end if;

  v_email := lower(trim(p_email));
  v_phone_digits := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');

  select exists (
    select 1
    from public.training_exam_students es
    join public.training_exam_batches eb on eb.id = es.batch_id
    left join public.training_bookings old_b on old_b.id = es.booking_id
    where eb.course_id = v_slot.course_id
      and es.status = 'submitted'
      and (
        lower(trim(coalesce(es.email, old_b.email, ''))) = v_email
        or (
          length(v_phone_digits) >= 10
          and regexp_replace(coalesce(es.phone, old_b.phone, ''), '\D', '', 'g') = v_phone_digits
        )
      )
  ) into v_already_completed;

  if v_already_completed then
    return jsonb_build_object(
      'success', false,
      'code', 'course_already_completed',
      'message', 'Você já concluiu este treinamento anteriormente. Uma nova inscrição para este curso não é permitida.',
      'course_id', v_slot.course_id,
      'course_name', coalesce(v_course.name, 'Treinamento')
    );
  end if;

  select * into v_existing
  from public.training_bookings
  where slot_id = v_slot.id
    and cancelled_at is null
    and (
      lower(trim(email)) = v_email
      or (
        lower(trim(name)) = lower(trim(p_name))
        and lower(trim(store)) = lower(trim(coalesce(p_store,'')))
      )
    )
  order by created_at desc
  limit 1;

  if found then
    return jsonb_build_object(
      'success', false,
      'code', 'already_registered_this_slot',
      'message', 'Você já está inscrito nesta turma.',
      'booking_id', v_existing.id,
      'slot_id', v_existing.slot_id,
      'slot_date', v_existing.slot_date,
      'slot_time', v_existing.slot_time,
      'attendance_status', v_existing.attendance_status
    );
  end if;

  if coalesce(v_slot.is_open, false) = false then
    return jsonb_build_object('success', false, 'message', 'Esta turma não está aberta para inscrição.');
  end if;

  select count(*)::int into v_occupied
  from public.training_bookings
  where slot_id = v_slot.id
    and cancelled_at is null;

  if coalesce(v_occupied, 0) >= coalesce(v_slot.capacity, 8) then
    return jsonb_build_object('success', false, 'message', 'Esta turma está lotada.');
  end if;

  select * into v_manager
  from public.training_store_managers m
  where m.is_active = true
    and lower(trim(m.store_name)) = lower(trim(coalesce(p_store,'')))
  order by case when lower(coalesce(m.manager_role,'')) like '%seminovo%' then 0 else 1 end, m.manager_name
  limit 1;

  v_cancel_token := encode(extensions.gen_random_bytes(24), 'hex');
  v_attendance_token := encode(extensions.gen_random_bytes(24), 'hex');

  begin
    insert into public.training_bookings (
      id, course_id, slot_id, slot_date, slot_time,
      name, email, phone, role, store, city,
      participant_name, participant_email, participant_phone, participant_role, participant_store, participant_city,
      manager_name, manager_email, manager_phone, manager_phone_digits, manager_role, manager_store_code, manager_store_name, manager_updated_at,
      cancel_token, attendance_token, attendance_status, created_at, updated_at
    ) values (
      extensions.gen_random_uuid(), v_slot.course_id, v_slot.id, v_slot.slot_date, v_slot.slot_time,
      trim(p_name), v_email, trim(coalesce(p_phone,'')), trim(coalesce(p_role,'')), trim(coalesce(p_store,'')), trim(coalesce(p_city,'')),
      trim(p_name), v_email, trim(coalesce(p_phone,'')), trim(coalesce(p_role,'')), trim(coalesce(p_store,'')), trim(coalesce(p_city,'')),
      v_manager.manager_name, v_manager.manager_email, v_manager.manager_phone, v_manager.manager_phone_digits, v_manager.manager_role, v_manager.store_code, v_manager.store_name, case when v_manager.manager_name is not null then now() else null end,
      v_cancel_token, v_attendance_token, 'pending', now(), now()
    ) returning id into v_booking_id;
  exception
    when unique_violation then
      select * into v_existing
      from public.training_bookings
      where slot_id = v_slot.id
        and cancelled_at is null
        and (
          lower(trim(email)) = v_email
          or (
            lower(trim(name)) = lower(trim(p_name))
            and lower(trim(store)) = lower(trim(coalesce(p_store,'')))
          )
        )
      order by created_at desc
      limit 1;

      return jsonb_build_object(
        'success', false,
        'code', 'already_registered_this_slot',
        'message', 'Você já está inscrito nesta turma.',
        'booking_id', v_existing.id,
        'slot_id', v_existing.slot_id,
        'slot_date', v_existing.slot_date,
        'slot_time', v_existing.slot_time,
        'attendance_status', v_existing.attendance_status
      );
  end;

  return jsonb_build_object(
    'success', true,
    'message', 'Inscrição confirmada.',
    'booking_id', v_booking_id,
    'slot_id', v_slot.id,
    'course_id', v_slot.course_id,
    'course_name', coalesce(v_course.name, 'Treinamento'),
    'slot_date', v_slot.slot_date,
    'slot_time', v_slot.slot_time,
    'cancel_token', v_cancel_token,
    'attendance_token', v_attendance_token
  );
end;
$function$;


notify pgrst, 'reload schema';
