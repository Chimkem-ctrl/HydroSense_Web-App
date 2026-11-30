create table public.hardware_inventory (
  device_id text primary key,
  name text not null,
  created_at timestamptz not null default now(),
  check (length(btrim(device_id)) between 1 and 100),
  check (length(btrim(name)) between 1 and 100)
);

create unique index hardware_inventory_device_id_lower on public.hardware_inventory (lower(device_id));

insert into public.hardware_inventory (device_id, name)
select device_id, device_id from (
  select distinct on (lower(device_id)) device_id
  from (
    select device_id from public.tanks
    union
    select device_id from public.device_statuses
  ) devices
  where length(btrim(device_id)) between 1 and 100
  order by lower(device_id), device_id
) existing;

alter table public.hardware_inventory enable row level security;
revoke all on public.hardware_inventory from public, anon, authenticated;
grant select, insert on public.hardware_inventory to service_role;
