alter table public.alerts
  add column if not exists delayed boolean not null default false,
  add column if not exists last_observed_at timestamptz,
  add column if not exists notification_revision integer not null default 0;

alter table public.readings
  add column if not exists device_id text,
  add column if not exists wifi_rssi integer;

alter table public.push_alert_queue
  add column if not exists alert_revision integer not null default 0;
alter table public.push_alert_queue
  drop constraint if exists push_alert_queue_alert_id_device_id_key;
create unique index if not exists push_alert_queue_alert_revision_idx
  on public.push_alert_queue (alert_id, device_id, alert_revision);

create table public.monitoring_alert_events (
  id uuid primary key default gen_random_uuid(),
  reading_id uuid not null references public.readings(id) on delete cascade,
  alert_id uuid not null references public.alerts(id) on delete cascade,
  parameter text not null,
  observed_at timestamptz not null,
  unique (reading_id, parameter)
);

alter table public.monitoring_alert_events enable row level security;
revoke all on public.monitoring_alert_events from public, anon, authenticated;
grant select, insert, update, delete on public.monitoring_alert_events to service_role;

create table public.web_alert_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  alert_id uuid not null references public.alerts(id) on delete cascade,
  alert_revision integer not null,
  tank_id uuid not null references public.tanks(id) on delete cascade,
  parameter text not null,
  value double precision not null,
  threshold text not null,
  severity text not null,
  delayed boolean not null,
  observed_at timestamptz not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (user_id, alert_id, alert_revision)
);
create index web_alert_notifications_unread_idx
  on public.web_alert_notifications (user_id, created_at, id) where read_at is null;
alter table public.web_alert_notifications enable row level security;
revoke all on public.web_alert_notifications from public, anon, authenticated;
grant select, insert, update, delete on public.web_alert_notifications to service_role;

create or replace function public.monitoring_site_key(value text)
returns text language sql immutable
set search_path = public
as $$
  select case lower(btrim(value))
    when 'camiguin, sagay multispecies hatchery' then 'camiguin-sagay'
    when 'camiguin, benoni experimental station' then 'camiguin-benoni'
    else nullif(lower(btrim(value)), '')
  end
$$;

create or replace function public.can_receive_monitoring_alert(p_user_id uuid, p_alert_id uuid)
returns boolean language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    join public.alerts a on a.id = p_alert_id
    join public.tanks t on t.id = a.tank_id
    where p.id = p_user_id and p.status = 'approved' and p.active
      and (p.role = 'admin' or (
        p.role in ('operator', 'manager')
        and public.monitoring_site_key(p.site) = public.monitoring_site_key(t.site)
      ))
  )
$$;

revoke all on function public.monitoring_site_key(text) from public, anon, authenticated;
revoke all on function public.can_receive_monitoring_alert(uuid, uuid) from public, anon, authenticated;
grant execute on function public.monitoring_site_key(text) to authenticated;
grant execute on function public.can_receive_monitoring_alert(uuid, uuid) to service_role;

create function public.current_user_can_receive_monitoring_alert(p_alert_id uuid)
returns boolean language sql stable security definer
set search_path = public
as $$
  select public.can_receive_monitoring_alert(auth.uid(), p_alert_id)
$$;
revoke all on function public.current_user_can_receive_monitoring_alert(uuid) from public, anon;
grant execute on function public.current_user_can_receive_monitoring_alert(uuid) to authenticated;

drop policy if exists "approved users can read alerts" on public.alerts;
create policy "users can read authorized alerts" on public.alerts
for select to authenticated using (public.current_user_can_receive_monitoring_alert(id));

create function public.enqueue_web_alert_notification() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.web_alert_notifications (
    user_id, alert_id, alert_revision, tank_id, parameter, value, threshold,
    severity, delayed, observed_at
  )
  select p.id, new.id, new.notification_revision, new.tank_id, new.parameter, new.value,
    new.threshold, new.severity, new.delayed, coalesce(new.last_observed_at, new.created_at)
  from public.profiles p join public.tanks t on t.id = new.tank_id
  where p.active and p.status = 'approved'
    and (p.role = 'admin' or (
      p.role in ('operator', 'manager')
      and public.monitoring_site_key(p.site) = public.monitoring_site_key(t.site)
    ))
  on conflict (user_id, alert_id, alert_revision) do nothing;
  return new;
end;
$$;
revoke all on function public.enqueue_web_alert_notification() from public, anon, authenticated;
create trigger alerts_enqueue_web_notification after insert on public.alerts
for each row execute function public.enqueue_web_alert_notification();
create trigger alerts_enqueue_web_escalation after update of notification_revision on public.alerts
for each row when (new.notification_revision > old.notification_revision)
execute function public.enqueue_web_alert_notification();

create or replace function public.enqueue_alert_push() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  queued_count integer;
  dispatch_url text;
  dispatch_key text;
begin
  insert into public.push_alert_queue (alert_id, device_id, user_id, alert_revision)
  select new.id, d.id, d.user_id, new.notification_revision
  from public.push_devices d
  join public.profiles p on p.id = d.user_id
  join public.tanks t on t.id = new.tank_id
  where d.active and p.active and p.status = 'approved'
    and (p.role = 'admin' or (
      p.role in ('operator', 'manager')
      and public.monitoring_site_key(p.site) = public.monitoring_site_key(t.site)
    ))
  on conflict (alert_id, device_id, alert_revision) do nothing;

  get diagnostics queued_count = row_count;
  if queued_count > 0 then
    begin
      select decrypted_secret into dispatch_url
      from vault.decrypted_secrets where name = 'hydrosense_push_dispatch_url';
      select decrypted_secret into dispatch_key
      from vault.decrypted_secrets where name = 'hydrosense_push_dispatch_key';
      if nullif(btrim(dispatch_url), '') is not null and nullif(btrim(dispatch_key), '') is not null then
        perform net.http_post(
          url := dispatch_url,
          headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-dispatch-key', dispatch_key),
          body := '{}'::jsonb
        );
      else
        raise warning 'Immediate push dispatch is not configured; scheduled dispatch remains available.';
      end if;
    exception when others then
      raise warning 'Could not queue immediate push dispatch (SQLSTATE %); scheduled dispatch remains available.', sqlstate;
    end;
  end if;
  return new;
end;
$$;

create trigger alerts_enqueue_escalation_push
after update of notification_revision on public.alerts
for each row when (new.notification_revision > old.notification_revision)
execute function public.enqueue_alert_push();

create or replace function public.claim_push_jobs(p_receipts boolean)
returns table (id uuid, alert_id uuid, device_id uuid, token text, claim_id uuid, attempts integer, ticket_id text, created_at timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  update public.push_alert_queue q set status = 'cancelled', error = 'Device or account no longer eligible'
  where q.status in ('pending', 'sending', 'accepted', 'checking') and not exists (
    select 1 from public.push_devices d
    where d.id = q.device_id and d.user_id = q.user_id and d.active
      and public.can_receive_monitoring_alert(q.user_id, q.alert_id)
  );
  return query
    update public.push_alert_queue q
    set status = case when p_receipts then 'checking' else 'sending' end,
        claimed_at = now(), claim_id = gen_random_uuid(),
        attempts = q.attempts + case when p_receipts then 0 else 1 end
    from public.push_devices d
    where q.id in (
      select queued.id from public.push_alert_queue queued
      where (case when p_receipts
        then (queued.status = 'accepted' and queued.next_attempt_at <= now()) or
             (queued.status = 'checking' and queued.claimed_at < now() - interval '5 minutes')
        else (queued.status = 'pending' and queued.next_attempt_at <= now()) or
             (queued.status = 'sending' and queued.claimed_at < now() - interval '5 minutes')
        end)
      order by queued.created_at, queued.id
      for update skip locked limit 30
    ) and d.id = q.device_id and d.user_id = q.user_id and d.active
      and public.can_receive_monitoring_alert(q.user_id, q.alert_id)
    returning q.id, q.alert_id, q.device_id, d.token, q.claim_id, q.attempts, q.ticket_id, q.created_at;
end;
$$;

create function public.process_monitoring_sample(
  p_tank_id uuid,
  p_sample jsonb,
  p_scheduled boolean,
  p_historical boolean,
  p_thresholds jsonb default null
)
returns jsonb language plpgsql security definer
set search_path = public
as $$
declare
  source uuid := (p_sample->>'sourceId')::uuid;
  observed timestamptz := (p_sample->>'recordedAt')::timestamptz;
  existing_id uuid;
  saved_id uuid;
  metric record;
  threshold_row record;
  low_value double precision;
  high_value double precision;
  severity_value text;
  threshold_text text;
  alert_row public.alerts%rowtype;
  changed boolean := false;
  violations jsonb := '[]'::jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_tank_id::text, 0));
  select id into existing_id from public.readings
    where tank_id = p_tank_id and source_id = source;
  if found then
    return jsonb_build_object('saved', true, 'readingId', existing_id, 'alertChanged',
      exists (select 1 from public.monitoring_alert_events where reading_id = existing_id));
  end if;

  for metric in
    select * from (values
      ('temperature', (p_sample->>'temperature')::double precision, 0.0, 2.0),
      ('do', (p_sample->>'doMgL')::double precision, 1.0, 1.0),
      ('ph', (p_sample->>'ph')::double precision, 0.5, 0.5)
    ) as metrics(parameter, value, below_margin, above_margin)
  loop
    if p_historical then
      if p_thresholds is null or not (p_thresholds ? metric.parameter) then
        raise exception 'Historical sample requires cached thresholds';
      end if;
      low_value := (p_thresholds->metric.parameter->>'min')::double precision;
      high_value := (p_thresholds->metric.parameter->>'max')::double precision;
    else
      select min_value, max_value into threshold_row
        from public.thresholds where parameter = metric.parameter;
      if not found then
        raise exception 'Missing threshold for %', metric.parameter;
      end if;
      low_value := threshold_row.min_value;
      high_value := threshold_row.max_value;
    end if;
    if (low_value is not null and metric.value < low_value) or
       (high_value is not null and metric.value > high_value) then
      severity_value := case
        when low_value is not null and metric.value < low_value and low_value - metric.value >= metric.below_margin then 'critical'
        when high_value is not null and metric.value > high_value and metric.value - high_value >= metric.above_margin then 'critical'
        else 'warning'
      end;
      threshold_text := concat_ws(' or ',
        case when low_value is not null then '>' || low_value::text end,
        case when high_value is not null then '<' || high_value::text end);
      violations := violations || jsonb_build_array(jsonb_build_object(
        'parameter', metric.parameter, 'value', metric.value,
        'severity', severity_value, 'threshold', threshold_text
      ));
    end if;
  end loop;

  if not p_scheduled and jsonb_array_length(violations) = 0 then
    return jsonb_build_object('saved', false, 'alertChanged', false);
  end if;

  insert into public.readings (tank_id, source_id, timestamp, temperature, do_mg_l, ph,
    do_saturation_pct, do_probe_temperature, device_id, wifi_rssi)
  values (p_tank_id, source, observed,
    (p_sample->>'temperature')::double precision, (p_sample->>'doMgL')::double precision,
    (p_sample->>'ph')::double precision, (p_sample->>'doSaturation')::double precision,
    (p_sample->>'doProbeTemperature')::double precision, p_sample->>'deviceId',
    (p_sample->>'wifiRssi')::integer)
  returning id into saved_id;

  for metric in select * from jsonb_to_recordset(violations)
    as v(parameter text, value double precision, severity text, threshold text)
  loop
    if p_historical then
      select * into alert_row from public.alerts
      where tank_id = p_tank_id and parameter = metric.parameter and delayed
        and severity = metric.severity and last_observed_at between observed - interval '45 seconds' and observed
      order by last_observed_at desc limit 1 for update;
    else
      select * into alert_row from public.alerts
      where tank_id = p_tank_id and parameter = metric.parameter and status = 'open'
      limit 1 for update;
    end if;
    if not found then
      insert into public.alerts (tank_id, parameter, value, threshold, severity, status, created_at, delayed, last_observed_at)
      values (p_tank_id, metric.parameter, metric.value, metric.threshold, metric.severity,
        case when p_historical then 'resolved' else 'open' end, observed, p_historical, observed)
      returning * into alert_row;
      changed := true;
    else
      if not p_historical and alert_row.severity = 'warning' and metric.severity = 'critical' then
        update public.alerts set severity = 'critical', value = metric.value, threshold = metric.threshold,
          last_observed_at = observed, notification_revision = notification_revision + 1
        where id = alert_row.id returning * into alert_row;
        changed := true;
      else
        update public.alerts set last_observed_at = greatest(last_observed_at, observed)
        where id = alert_row.id;
      end if;
    end if;
    insert into public.monitoring_alert_events (reading_id, alert_id, parameter, observed_at)
    values (saved_id, alert_row.id, metric.parameter, observed);
  end loop;
  return jsonb_build_object('saved', true, 'readingId', saved_id, 'alertChanged', changed);
end;
$$;

revoke all on function public.process_monitoring_sample(uuid, jsonb, boolean, boolean, jsonb)
  from public, anon, authenticated;
grant execute on function public.process_monitoring_sample(uuid, jsonb, boolean, boolean, jsonb)
  to service_role;

create policy "approved users receive authorized monitoring broadcasts"
on realtime.messages for select to authenticated
using (
  extension = 'broadcast' and exists (
    select 1 from public.profiles p join public.tanks t
      on (select realtime.topic()) = 'monitoring:' || t.id::text
    where p.id = (select auth.uid()) and p.active and p.status = 'approved'
      and (p.role = 'admin' or (
        p.role in ('operator', 'manager')
        and public.monitoring_site_key(p.site) = public.monitoring_site_key(t.site)
      ))
  )
);
