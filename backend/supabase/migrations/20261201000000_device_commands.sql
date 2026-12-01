create table public.device_commands (
  id uuid primary key default gen_random_uuid(),
  tank_id uuid not null references public.tanks(id) on delete cascade,
  device_id text not null,
  type text not null check (type in ('do_calibrate_zero', 'do_calibrate_100', 'do_salinity')),
  value integer check (value is null or (value >= 0 and value <= 65535)),
  status text not null default 'pending' check (status in ('pending', 'sent', 'done', 'failed', 'expired')),
  message text,
  requested_by text not null,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  completed_at timestamptz,
  check (type <> 'do_salinity' or value is not null)
);

create index device_commands_device_status_idx on public.device_commands (device_id, status, created_at);
create index device_commands_tank_created_idx on public.device_commands (tank_id, created_at desc);

alter table public.device_commands enable row level security;
revoke all on table public.device_commands from public, anon, authenticated;
grant select, insert, update, delete on table public.device_commands to service_role;
