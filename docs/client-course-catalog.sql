-- Add client navigation without modifying existing course identities or participant rows.
create table public.training_clients (
  id uuid primary key default gen_random_uuid(),
  name text not null check(length(btrim(name)) between 2 and 160),
  slug text not null unique,
  logo_path text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create table public.training_course_clients (
  course_id uuid primary key references public.training_courses(id),
  client_id uuid not null references public.training_clients(id),
  created_at timestamptz not null default now()
);
create index training_course_clients_client on public.training_course_clients(client_id);
alter table public.training_clients enable row level security;
alter table public.training_course_clients enable row level security;
revoke all on public.training_clients, public.training_course_clients from public,anon,authenticated;
grant select on public.training_clients, public.training_course_clients to service_role;

insert into public.training_clients(name,slug,logo_path)
values('Grupo Jorlan','grupo-jorlan','assets/clientes/grupo-jorlan.png')
on conflict(slug) do nothing;
insert into public.training_course_clients(course_id,client_id)
select c.id,cl.id from public.training_courses c
cross join public.training_clients cl where cl.slug='grupo-jorlan'
on conflict(course_id) do nothing;

create function public.training_assign_default_client()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.training_course_clients(course_id,client_id)
  select new.id,id from public.training_clients where slug='grupo-jorlan'
  on conflict(course_id) do nothing;
  return new;
end;
$$;
revoke all on function public.training_assign_default_client() from public,anon,authenticated;
create trigger training_course_default_client
after insert on public.training_courses
for each row execute function public.training_assign_default_client();

-- Private implementation: only the checked wrappers below expose catalog data.
create function public.training_client_catalog_data(p_include_inactive boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('clients',coalesce(jsonb_agg(
    jsonb_build_object('id',cl.id,'name',cl.name,'slug',cl.slug,'logo_path',cl.logo_path,
      'is_active',cl.is_active,'courses',(
        select coalesce(jsonb_agg(jsonb_build_object(
          'id',c.id,'name',c.name,'slug',c.slug,'description',coalesce(c.description,''),
          'default_duration_minutes',c.default_duration_minutes,
          'exam_duration_minutes',c.exam_duration_minutes,'is_active',c.is_active
        ) order by c.is_active desc,c.name,c.id),'[]'::jsonb)
        from public.training_course_clients m join public.training_courses c on c.id=m.course_id
        where m.client_id=cl.id and (p_include_inactive or c.is_active)
      )) order by cl.is_active desc,cl.name,cl.id),'[]'::jsonb))
  from public.training_clients cl where p_include_inactive or cl.is_active;
$$;
revoke all on function public.training_client_catalog_data(boolean) from public,anon,authenticated;
grant execute on function public.training_client_catalog_data(boolean) to service_role;

create function public.training_get_client_catalog()
returns jsonb language sql stable security definer set search_path='' as $$
  select public.training_client_catalog_data(false);
$$;
revoke all on function public.training_get_client_catalog() from public;
grant execute on function public.training_get_client_catalog() to anon,authenticated,service_role;

create function public.training_admin_get_client_catalog(p_session_token text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform public.training_admin_require_session(p_session_token);
  return public.training_client_catalog_data(true);
end;
$$;
revoke all on function public.training_admin_get_client_catalog(text) from public;
grant execute on function public.training_admin_get_client_catalog(text) to anon,authenticated,service_role;
notify pgrst,'reload schema';
