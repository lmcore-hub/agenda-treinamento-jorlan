create table public.training_slot_sources (
  slot_id uuid primary key references public.training_slots(id),
  actual_started_at timestamptz,
  plaud_file_id text,
  plaud_recorded_at timestamptz,
  linked_by uuid references public.training_admin_users(id),
  updated_at timestamptz not null default now()
);
alter table public.training_slot_sources enable row level security;
revoke all on public.training_slot_sources from public, anon, authenticated;
grant select,insert,update on public.training_slot_sources to service_role;

create function public.training_admin_get_slot_sources(p_session_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.training_admin_require_session(p_session_token);
  return (select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) from public.training_slot_sources s);
end;
$$;
create function public.training_admin_save_slot_source(
  p_session_token text, p_slot_id uuid, p_actual_started_at timestamptz
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_source public.training_slot_sources; v_user uuid;
begin
  v_user := public.training_admin_require_session(p_session_token);
  if not exists(select 1 from public.training_slots where id=p_slot_id) then
    raise exception 'Turma não encontrada.';
  end if;
  insert into public.training_slot_sources(slot_id,actual_started_at,linked_by)
    values(p_slot_id,p_actual_started_at,v_user)
    on conflict(slot_id) do update
    set actual_started_at=excluded.actual_started_at,updated_at=now()
    returning * into v_source;
  -- Recording association is intentionally retained when the start time changes.
  return to_jsonb(v_source);
end;
$$;
revoke all on function public.training_admin_get_slot_sources(text) from public;
revoke all on function public.training_admin_save_slot_source(text,uuid,timestamptz) from public;
grant execute on function public.training_admin_get_slot_sources(text) to anon,authenticated;
grant execute on function public.training_admin_save_slot_source(text,uuid,timestamptz) to anon,authenticated;
notify pgrst, 'reload schema';
