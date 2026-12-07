-- Server-only data for the site integration. Browser roles receive no table access.
create table public.training_sondagem_connections (
  admin_user_id uuid primary key references public.training_admin_users(id),
  client_id text not null,
  access_token_encrypted text not null,
  refresh_token_encrypted text,
  expires_at timestamptz not null,
  account jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create table public.training_sondagem_oauth_states (
  state_hash text primary key,
  admin_user_id uuid not null references public.training_admin_users(id),
  client_id text not null,
  verifier_encrypted text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create table public.training_sondagem_drafts (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid not null references public.training_admin_users(id),
  course_id uuid not null references public.training_courses(id),
  slot_id uuid not null references public.training_slots(id),
  recording_id text not null,
  recording jsonb not null,
  source_ref text not null,
  transcript text not null,
  transcript_hash text not null,
  title text not null,
  concept text not null,
  questions jsonb not null check(jsonb_typeof(questions)='array' and jsonb_array_length(questions)=10),
  generated_model text not null,
  response_id text,
  status text not null default 'draft' check(status in ('draft','approved')),
  bank_id uuid references public.training_sondagem_banks(id),
  created_at timestamptz not null default now(),
  approved_at timestamptz
);
create index training_sondagem_draft_owner_created on public.training_sondagem_drafts(admin_user_id,created_at desc);
alter table public.training_sondagem_connections enable row level security;
alter table public.training_sondagem_oauth_states enable row level security;
alter table public.training_sondagem_drafts enable row level security;
revoke all on public.training_sondagem_connections,public.training_sondagem_oauth_states,public.training_sondagem_drafts
  from public,anon,authenticated;
grant select,insert,update,delete on public.training_sondagem_connections,public.training_sondagem_oauth_states to service_role;
grant select,insert,update on public.training_sondagem_drafts to service_role;

create or replace function public.training_approve_sondagem_draft(
  p_draft_id uuid,p_admin_user_id uuid,p_title text,p_concept text,p_questions jsonb
) returns jsonb language plpgsql security invoker set search_path=''
as $$
declare d public.training_sondagem_drafts; q jsonb; bank jsonb;
begin
  select * into d from public.training_sondagem_drafts
    where id=p_draft_id and admin_user_id=p_admin_user_id for update;
  if not found then raise exception 'Rascunho não encontrado para este administrador.'; end if;
  if d.status='approved' then
    select to_jsonb(b) into bank from public.training_sondagem_banks b where b.id=d.bank_id;
    return jsonb_build_object('bank',bank,'draft_id',d.id,'status','approved');
  end if;
  if jsonb_typeof(p_questions) is distinct from 'array' or jsonb_array_length(p_questions)<>10 then
    raise exception 'Revise as 10 questões antes de liberar a sondagem.';
  end if;
  for q in select value from jsonb_array_elements(p_questions) loop
    if length(btrim(coalesce(q->>'source_quote',''))) < 20
      or strpos(lower(regexp_replace(d.transcript,'\s+',' ','g')),
                lower(regexp_replace(btrim(q->>'source_quote'),'\s+',' ','g'))) = 0 then
      raise exception 'Cada questão precisa preservar um trecho de apoio presente na transcrição original.';
    end if;
  end loop;
  bank := public.training_create_sondagem_bank(d.course_id,p_title,p_concept,d.source_ref,p_questions,d.slot_id,p_admin_user_id);
  update public.training_sondagem_drafts set title=btrim(p_title),concept=btrim(p_concept),questions=p_questions,
    status='approved',bank_id=(bank->>'id')::uuid,approved_at=now() where id=d.id;
  return jsonb_build_object('bank',bank,'draft_id',d.id,'status','approved');
end;
$$;
revoke all on function public.training_approve_sondagem_draft(uuid,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.training_approve_sondagem_draft(uuid,uuid,text,text,jsonb) to service_role;
