-- Additive foundation. Existing participants, names, answers, grades and question rows remain unchanged.
-- Execute once before deploying training-exam.ts. No audio-derived questions are seeded here.
create table if not exists public.training_sondagem_banks (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.training_courses(id),
  slot_id uuid references public.training_slots(id),
  version integer not null check (version > 0),
  title text not null,
  concept text not null,
  source_ref text not null,
  question_ids bigint[] not null,
  is_legacy boolean not null default false,
  created_by uuid references public.training_admin_users(id),
  created_at timestamptz not null default now(),
  unique (course_id, version),
  check (is_legacy or (cardinality(question_ids) = 10 and slot_id is not null))
);
create unique index if not exists training_sondagem_one_legacy_per_course
  on public.training_sondagem_banks(course_id) where is_legacy;
alter table public.training_sondagem_banks enable row level security;
revoke all on public.training_sondagem_banks from public, anon, authenticated;
grant select, insert on public.training_sondagem_banks to service_role;

create table if not exists public.training_exam_batch_banks (
  batch_id uuid primary key references public.training_exam_batches(id) on delete cascade,
  bank_id uuid not null references public.training_sondagem_banks(id),
  created_at timestamptz not null default now()
);
alter table public.training_exam_batch_banks enable row level security;
revoke all on public.training_exam_batch_banks from public, anon, authenticated;
grant select, insert on public.training_exam_batch_banks to service_role;

-- Freeze the legacy pool membership in metadata without rewriting any existing question or exam.
insert into public.training_sondagem_banks
  (course_id, version, title, concept, source_ref, question_ids, is_legacy)
select c.id, 1, c.name, 'Banco histórico preservado', 'Banco existente anterior às sondagens por curso',
  array(select q.id from public.training_exam_questions q where q.active order by q.id), true
from public.training_courses c
where c.id = 'e7199319-b53f-4081-b1c0-fc07366837a3'::uuid
  and not exists (select 1 from public.training_sondagem_banks b where b.course_id=c.id and b.is_legacy);


-- Record the legacy version for all existing official batches without updating those batches.
insert into public.training_exam_batch_banks(batch_id,bank_id)
select b.id,bank.id from public.training_exam_batches b
join public.training_sondagem_banks bank on bank.course_id=b.course_id and bank.is_legacy
on conflict (batch_id) do nothing;

create or replace function public.training_create_sondagem_bank(
  p_course_id uuid,
  p_title text,
  p_concept text,
  p_source_ref text,
  p_questions jsonb,
  p_slot_id uuid,
  p_created_by uuid default null
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  q jsonb;
  question_id bigint;
  ids bigint[] := '{}'::bigint[];
  bank public.training_sondagem_banks;
  next_version integer;
begin
  if not exists (select 1 from public.training_courses where id=p_course_id) then
    raise exception 'Curso não encontrado.';
  end if;
  if not exists (select 1 from public.training_slots where id=p_slot_id and course_id=p_course_id) then
    raise exception 'Selecione a turma deste curso correspondente ao conteúdo apresentado.';
  end if;
  if length(btrim(coalesce(p_title,''))) not between 3 and 200
    or length(btrim(coalesce(p_concept,''))) not between 3 and 4000
    or length(btrim(coalesce(p_source_ref,''))) not between 3 and 2000 then
    raise exception 'Informe título, conceitos avaliados e referência do áudio ou material apresentado.';
  end if;
  if jsonb_typeof(p_questions) is distinct from 'array' then
    raise exception 'A sondagem deve conter exatamente 10 questões.';
  end if;
  if jsonb_array_length(p_questions) <> 10 or octet_length(p_questions::text) > 1000000 then
    raise exception 'A sondagem deve conter exatamente 10 questões em um documento de até 1 MB.';
  end if;
  -- Serializes versions and duplicate checks for this one course; never locks participant records.
  perform pg_advisory_xact_lock(hashtextextended(p_course_id::text, 728312));
  for q in select value from jsonb_array_elements(p_questions) loop
    if jsonb_typeof(q) is distinct from 'object'
      or length(btrim(coalesce(q->>'stem',''))) not between 20 and 4000
      or length(btrim(coalesce(q->>'topic',''))) not between 1 and 200
      or length(btrim(coalesce(q->>'option_a',''))) not between 1 and 2000
      or length(btrim(coalesce(q->>'option_b',''))) not between 1 and 2000
      or length(btrim(coalesce(q->>'option_c',''))) not between 1 and 2000
      or length(btrim(coalesce(q->>'option_d',''))) not between 1 and 2000
      or coalesce(q->>'correct_option','') not in ('A','B','C','D')
      or length(btrim(coalesce(q->>'explanation',''))) not between 10 and 4000
      or coalesce(q->>'difficulty','muito_dificil') not in ('medio_dificil','muito_dificil') then
      raise exception 'Cada questão exige tema, enunciado, quatro alternativas, gabarito e justificativa. Use dificuldade medio_dificil ou muito_dificil.';
    end if;
    if (select count(distinct lower(regexp_replace(btrim(v), '\s+', ' ', 'g')))
        from unnest(array[q->>'option_a',q->>'option_b',q->>'option_c',q->>'option_d']) v) <> 4 then
      raise exception 'As quatro alternativas de cada questão devem ser diferentes.';
    end if;
    if (select count(*) from jsonb_array_elements(p_questions) x
        where lower(regexp_replace(btrim(x->>'stem'), '\s+', ' ', 'g')) =
              lower(regexp_replace(btrim(q->>'stem'), '\s+', ' ', 'g'))) <> 1 then
      raise exception 'A sondagem contém enunciados repetidos.';
    end if;
    if exists (
      select 1 from public.training_sondagem_banks b
      join public.training_exam_questions old_q on old_q.id=any(b.question_ids)
      where b.course_id=p_course_id
        and lower(regexp_replace(btrim(old_q.stem), '\s+', ' ', 'g')) =
            lower(regexp_replace(btrim(q->>'stem'), '\s+', ' ', 'g'))
    ) then
      raise exception 'Este enunciado já foi utilizado em uma sondagem deste curso. Escreva uma nova questão sobre o conceito.';
    end if;
  end loop;
  select coalesce(max(version),0)+1 into next_version
    from public.training_sondagem_banks where course_id=p_course_id;
  for q in select value from jsonb_array_elements(p_questions) loop
    insert into public.training_exam_questions
      (difficulty,topic,stem,option_a,option_b,option_c,option_d,correct_option,explanation,active)
    values (coalesce(q->>'difficulty','muito_dificil'), btrim(q->>'topic'), btrim(q->>'stem'),
      btrim(q->>'option_a'),btrim(q->>'option_b'),btrim(q->>'option_c'),btrim(q->>'option_d'),
      q->>'correct_option',btrim(q->>'explanation'),true)
    returning id into question_id;
    ids := array_append(ids,question_id);
  end loop;
  insert into public.training_sondagem_banks
    (course_id,slot_id,version,title,concept,source_ref,question_ids,created_by)
  values (p_course_id,p_slot_id,next_version,btrim(p_title),btrim(p_concept),btrim(p_source_ref),ids,p_created_by)
  returning * into bank;
  return to_jsonb(bank);
end;
$$;
revoke all on function public.training_create_sondagem_bank(uuid,text,text,text,jsonb,uuid,uuid)
  from public, anon, authenticated;
grant execute on function public.training_create_sondagem_bank(uuid,text,text,text,jsonb,uuid,uuid)
  to service_role;
