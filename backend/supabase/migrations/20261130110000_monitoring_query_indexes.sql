create index if not exists readings_tank_timestamp_id_idx
  on public.readings (tank_id, timestamp desc, id desc);

create index if not exists alerts_created_at_idx
  on public.alerts (created_at desc);

create index if not exists alerts_tank_created_at_idx
  on public.alerts (tank_id, created_at desc);

create index if not exists activity_logs_occurred_at_idx
  on public.activity_logs (occurred_at desc);

create index if not exists alert_responses_alert_created_at_idx
  on public.alert_responses (alert_id, created_at);

create or replace function public.latest_tank_readings()
returns table (
  tank_id uuid,
  "timestamp" timestamptz,
  temperature double precision,
  do_mg_l double precision,
  ph double precision
)
language sql stable security invoker
set search_path = public
as $$
  select t.id, r.timestamp, r.temperature, r.do_mg_l, r.ph
  from public.tanks t
  cross join lateral (
    select reading.timestamp, reading.temperature, reading.do_mg_l, reading.ph
    from public.readings reading
    where reading.tank_id = t.id
    order by reading.timestamp desc, reading.id desc
    limit 1
  ) r
$$;
