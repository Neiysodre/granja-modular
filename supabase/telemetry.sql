-- Execute no SQL Editor do projeto Supabase antes de usar a telemetria.
create table if not exists public.telemetry_readings (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete cascade,
  device_id text not null,
  temperature_c double precision not null check (temperature_c between -40 and 80),
  humidity_pct double precision not null check (humidity_pct between 0 and 100),
  pressure_hpa double precision not null check (pressure_hpa between 300 and 1100),
  water_level_pct double precision not null check (water_level_pct between 0 and 100),
  reading_mode text not null check (reading_mode in ('test', 'sensor')),
  received_at timestamptz not null default now()
);

create index if not exists telemetry_readings_farm_received_idx
  on public.telemetry_readings(farm_id, received_at desc);

alter table public.telemetry_readings enable row level security;

drop policy if exists "Members can read farm telemetry" on public.telemetry_readings;
create policy "Members can read farm telemetry"
  on public.telemetry_readings for select to authenticated
  using (public.is_farm_member(farm_id));

revoke all on public.telemetry_readings from anon, authenticated;
grant select on public.telemetry_readings to authenticated;
grant insert on public.telemetry_readings to service_role;
