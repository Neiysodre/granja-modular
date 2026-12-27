-- Execute no SQL Editor do projeto Supabase antes de publicar o frontend.
create table if not exists public.farms (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  city text not null default '',
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.farm_members (
  farm_id uuid not null references public.farms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'owner' check (role in ('owner', 'operator')),
  created_at timestamptz not null default now(),
  primary key (farm_id, user_id)
);

create table if not exists public.farm_settings (
  farm_id uuid primary key references public.farms(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.flocks (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete cascade,
  data jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists public.records (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete cascade,
  data jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists farm_members_user_id_idx on public.farm_members(user_id);
create index if not exists flocks_farm_id_created_at_idx on public.flocks(farm_id, created_at desc);
create index if not exists records_farm_id_created_at_idx on public.records(farm_id, created_at desc);

create or replace function public.is_farm_member(target_farm_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.farm_members
    where farm_id = target_farm_id
      and user_id = (select auth.uid())
  );
$$;

create or replace function public.create_my_farm(
  p_name text default null,
  p_city text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  current_user_id uuid := auth.uid();
  new_farm_id uuid;
  farm_name text;
  farm_city text;
begin
  if current_user_id is null then
    raise exception 'Autenticação necessária para criar a granja';
  end if;

  select farm_id into new_farm_id
  from public.farm_members
  where user_id = current_user_id
  order by created_at
  limit 1;

  if new_farm_id is not null then
    return new_farm_id;
  end if;

  farm_name := coalesce(nullif(p_name, ''), nullif(auth.jwt() -> 'user_metadata' ->> 'farm_name', ''), 'Minha granja');
  farm_city := coalesce(nullif(p_city, ''), nullif(auth.jwt() -> 'user_metadata' ->> 'city', ''), '');
  insert into public.farms (name, city, owner_id)
  values (farm_name, farm_city, current_user_id)
  returning id into new_farm_id;

  insert into public.farm_members (farm_id, user_id, role)
  values (new_farm_id, current_user_id, 'owner');

  insert into public.farm_settings (farm_id, data)
  values (new_farm_id, jsonb_build_object(
    'granjaNome', farm_name,
    'cidade', farm_city
  ));

  return new_farm_id;
end;
$$;

alter table public.farms enable row level security;
alter table public.farm_members enable row level security;
alter table public.farm_settings enable row level security;
alter table public.flocks enable row level security;
alter table public.records enable row level security;

drop policy if exists "Members can read their farms" on public.farms;
create policy "Members can read their farms"
  on public.farms for select to authenticated
  using (public.is_farm_member(id));

drop policy if exists "Owners can update their farms" on public.farms;
drop policy if exists "Members can update farm details" on public.farms;
create policy "Members can update farm details"
  on public.farms for update to authenticated
  using (public.is_farm_member(id))
  with check (public.is_farm_member(id));

drop policy if exists "Members can read farm membership" on public.farm_members;
create policy "Members can read farm membership"
  on public.farm_members for select to authenticated
  using (public.is_farm_member(farm_id));

drop policy if exists "Members can access farm settings" on public.farm_settings;
create policy "Members can access farm settings"
  on public.farm_settings for all to authenticated
  using (public.is_farm_member(farm_id))
  with check (public.is_farm_member(farm_id));

drop policy if exists "Members can access farm flocks" on public.flocks;
create policy "Members can access farm flocks"
  on public.flocks for all to authenticated
  using (public.is_farm_member(farm_id))
  with check (public.is_farm_member(farm_id));

drop policy if exists "Members can access farm records" on public.records;
create policy "Members can access farm records"
  on public.records for all to authenticated
  using (public.is_farm_member(farm_id))
  with check (public.is_farm_member(farm_id));

revoke all on function public.is_farm_member(uuid) from public;
grant execute on function public.is_farm_member(uuid) to authenticated;
drop function if exists public.create_my_farm(text, text, text);
revoke all on function public.create_my_farm(text, text) from public;
grant execute on function public.create_my_farm(text, text) to authenticated;

grant select on public.farms to authenticated;
grant update (name, city) on public.farms to authenticated;
grant select on public.farm_members to authenticated;
grant select, insert, update, delete on public.farm_settings, public.flocks, public.records to authenticated;
