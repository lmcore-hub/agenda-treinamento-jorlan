-- User-confirmed dispatch log. Opening wa.me alone is never treated as sent/delivered.
-- No existing user, course, slot, booking, message or exam record is changed.
create table public.training_whatsapp_dispatches (
  slot_id uuid not null references public.training_slots(id),
  booking_id uuid not null references public.training_bookings(id),
  message_kind text not null check (message_kind in ('orientation','presence','confirmation')),
  sent_at timestamptz not null default now(),
  marked_by uuid not null references public.training_admin_users(id),
  primary key (slot_id, booking_id, message_kind)
);
alter table public.training_whatsapp_dispatches enable row level security;
revoke all on public.training_whatsapp_dispatches from public, anon, authenticated;

create function public.training_admin_get_whatsapp_dispatches(p_session_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.training_admin_require_session(p_session_token);
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'slot_id', d.slot_id,
    'booking_id', d.booking_id,
    'message_kind', d.message_kind,
    'sent_at', d.sent_at
  ) order by d.sent_at desc), '[]'::jsonb)
  from public.training_whatsapp_dispatches d);
end;
$$;

create function public.training_admin_mark_whatsapp_sent(
  p_session_token text,
  p_slot_id uuid,
  p_booking_id uuid,
  p_message_kind text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_admin_id uuid;
  v_booking_id uuid;
  v_dispatch public.training_whatsapp_dispatches;
begin
  v_admin_id := public.training_admin_require_session(p_session_token);
  if p_message_kind is null or p_message_kind not in ('orientation','presence','confirmation') then
    raise exception 'Tipo de mensagem inválido.';
  end if;
  -- Lock the row so transfer/cancellation cannot race this membership check.
  select b.id into v_booking_id from public.training_bookings b
  where b.id=p_booking_id and b.slot_id=p_slot_id and b.cancelled_at is null
  for update;
  if v_booking_id is null then
    raise exception 'Inscrição ativa não encontrada nesta turma.';
  end if;
  insert into public.training_whatsapp_dispatches(slot_id, booking_id, message_kind, marked_by)
    values (p_slot_id, p_booking_id, p_message_kind, v_admin_id)
    on conflict (slot_id, booking_id, message_kind) do update
      set sent_at=now(), marked_by=excluded.marked_by
    returning * into v_dispatch;
  return jsonb_build_object(
    'slot_id',v_dispatch.slot_id,
    'booking_id',v_dispatch.booking_id,
    'message_kind',v_dispatch.message_kind,
    'sent_at',v_dispatch.sent_at
  );
end;
$$;
revoke all on function public.training_admin_get_whatsapp_dispatches(text) from public;
revoke all on function public.training_admin_mark_whatsapp_sent(text,uuid,uuid,text) from public;
grant execute on function public.training_admin_get_whatsapp_dispatches(text) to anon, authenticated;
grant execute on function public.training_admin_mark_whatsapp_sent(text,uuid,uuid,text) to anon, authenticated;
notify pgrst, 'reload schema';
