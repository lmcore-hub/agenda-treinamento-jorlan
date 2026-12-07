-- Additive configuration: no existing course, user, booking or exam rows changed.
create table public.training_course_messages (
  course_id uuid primary key references public.training_courses(id),
  whatsapp_template text check (length(whatsapp_template) <= 10000),
  updated_at timestamptz not null default now()
);
alter table public.training_course_messages enable row level security;
revoke all on table public.training_course_messages from public, anon, authenticated;

create function public.training_admin_get_course_messages(p_session_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.training_admin_require_session(p_session_token);
  return (select coalesce(jsonb_agg(jsonb_build_object('course_id', course_id,
    'whatsapp_template', whatsapp_template)), '[]'::jsonb) from public.training_course_messages);
end;
$$;

create function public.training_admin_save_course_with_message(
  p_session_token text, p_course_id uuid, p_name text, p_description text,
  p_default_duration_minutes integer, p_exam_duration_minutes integer,
  p_is_active boolean, p_whatsapp_template text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_result jsonb; v_id uuid; v_template text; v_field text;
begin
  perform public.training_admin_require_session(p_session_token);
  v_template := nullif(btrim(coalesce(p_whatsapp_template,'')), '');
  if length(v_template) > 10000 then
    raise exception 'A mensagem deve ter no máximo 10.000 caracteres.';
  end if;
  for v_field in select m[1] from regexp_matches(v_template, '\{([^{}]+)\}', 'g') m loop
    if v_field not in ('nome','curso','data','horario','link_reuniao') then
      raise exception 'Campo desconhecido na mensagem: {%}', v_field;
    end if;
  end loop;
  -- Existing course RPC and message are committed together, or rolled back together.
  v_result := public.training_admin_save_course(p_session_token, p_course_id, p_name,
    p_description, p_default_duration_minutes, p_exam_duration_minutes, p_is_active);
  v_id := (v_result->'course'->>'id')::uuid;
  insert into public.training_course_messages(course_id, whatsapp_template)
    values (v_id, v_template)
    on conflict (course_id) do update
    set whatsapp_template = excluded.whatsapp_template, updated_at = now();
  return v_result;
end;
$$;
revoke all on function public.training_admin_get_course_messages(text) from public;
revoke all on function public.training_admin_save_course_with_message(text,uuid,text,text,integer,integer,boolean,text) from public;
grant execute on function public.training_admin_get_course_messages(text) to anon, authenticated;
grant execute on function public.training_admin_save_course_with_message(text,uuid,text,text,integer,integer,boolean,text) to anon, authenticated;
notify pgrst, 'reload schema';
