create table public.push_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  token text not null unique,
  active boolean not null default true,
  updated_at timestamptz not null default now()
);

create table public.push_alert_queue (
  id uuid primary key default gen_random_uuid(),
  alert_id uuid not null references public.alerts(id) on delete cascade,
  device_id uuid not null references public.push_devices(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'sending', 'accepted', 'checking', 'provider_accepted', 'failed', 'cancelled')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  claimed_at timestamptz,
  claim_id uuid,
  ticket_id text,
  error text,
  created_at timestamptz not null default now(),
  unique (alert_id, device_id)
);

alter table public.push_devices enable row level security;
alter table public.push_alert_queue enable row level security;
revoke all on public.push_devices, public.push_alert_queue from public, anon, authenticated;
grant select, insert, update, delete on public.push_devices, public.push_alert_queue to service_role;
create index push_alert_queue_due_idx on public.push_alert_queue (status, next_attempt_at);

create function public.register_push_device(p_user_id uuid, p_token text, p_previous_token text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_previous_token is not null and p_previous_token <> p_token then
    update public.push_devices set active = false
    where user_id = p_user_id and token = p_previous_token;
  end if;
  insert into public.push_devices (user_id, token) values (p_user_id, p_token)
  on conflict (token) do update set user_id = excluded.user_id, active = true, updated_at = now();
end;
$$;

create function public.enqueue_alert_push() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.push_alert_queue (alert_id, device_id, user_id)
  select new.id, d.id, d.user_id from public.push_devices d
  join public.profiles p on p.id = d.user_id
  where d.active and p.status = 'approved' and p.active;
  return new;
end;
$$;

create trigger alerts_enqueue_push after insert on public.alerts
for each row execute function public.enqueue_alert_push();

create function public.claim_push_jobs(p_receipts boolean)
returns table (id uuid, alert_id uuid, device_id uuid, token text, claim_id uuid, attempts integer, ticket_id text, created_at timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  update public.push_alert_queue q set status = 'cancelled', error = 'Device or account no longer eligible'
  where q.status in ('pending', 'sending', 'accepted', 'checking') and not exists (
    select 1 from public.push_devices d join public.profiles p on p.id = d.user_id
    where d.id = q.device_id and d.user_id = q.user_id and d.active and p.status = 'approved' and p.active
  );
  return query
    update public.push_alert_queue q
    set status = case when p_receipts then 'checking' else 'sending' end,
        claimed_at = now(), claim_id = gen_random_uuid(),
        attempts = q.attempts + case when p_receipts then 0 else 1 end
    from public.push_devices d, public.profiles p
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
      and p.id = q.user_id and p.status = 'approved' and p.active
    returning q.id, q.alert_id, q.device_id, d.token, q.claim_id, q.attempts, q.ticket_id, q.created_at;
end;
$$;

revoke all on function public.register_push_device(uuid, text, text) from public, anon, authenticated;
revoke all on function public.enqueue_alert_push() from public, anon, authenticated;
revoke all on function public.claim_push_jobs(boolean) from public, anon, authenticated;
grant execute on function public.register_push_device(uuid, text, text) to service_role;
grant execute on function public.claim_push_jobs(boolean) to service_role;

drop trigger if exists alerts_enqueue_sms on public.alerts;
do $$
begin
  if to_regclass('public.sms_alert_queue') is not null then
    update public.sms_alert_queue set status = 'cancelled', completed_at = now() where status = 'pending';
  end if;
end;
$$;
