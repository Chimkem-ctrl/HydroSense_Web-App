create table public.sms_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  phone text not null check (phone ~ '^\+[1-9][0-9]{6,14}$')
);

create table public.sms_tank_subscriptions (
  user_id uuid not null references public.sms_preferences(user_id) on delete cascade,
  tank_id uuid not null references public.tanks(id) on delete cascade,
  primary key (user_id, tank_id)
);

alter table public.sms_preferences enable row level security;
alter table public.sms_tank_subscriptions enable row level security;
revoke all on public.sms_preferences, public.sms_tank_subscriptions from public, anon, authenticated;
grant select on public.sms_preferences, public.sms_tank_subscriptions to service_role;

-- Messages queued before explicit opt-in must not be sent.
update public.sms_alert_queue set status = 'cancelled', completed_at = now()
where status = 'pending';

create function public.save_sms_preferences(p_user_id uuid, p_phone text, p_tank_ids uuid[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_phone !~ '^\+[1-9][0-9]{6,14}$' then
    raise exception 'Enter a phone number in international format.' using errcode = '22023';
  end if;
  insert into public.sms_preferences (user_id, phone) values (p_user_id, p_phone)
  on conflict (user_id) do update set phone = excluded.phone;
  delete from public.sms_tank_subscriptions where user_id = p_user_id;
  insert into public.sms_tank_subscriptions (user_id, tank_id)
  select p_user_id, tank_id from unnest(p_tank_ids) as tank_id;
end;
$$;

create or replace function public.enqueue_alert_sms() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  tank_name text;
  sms_message text;
begin
  select left(regexp_replace(name, '[^a-zA-Z0-9 ._-]', '', 'g'), 40)
    into tank_name from public.tanks where id = new.tank_id;
  sms_message := format('HydroSense %s: %s %s = %s. Check the app.',
    tank_name, new.severity, left(regexp_replace(new.parameter, '[^a-zA-Z0-9 _-]', '', 'g'), 20), new.value);
  insert into public.sms_alert_queue (alert_id, tank_id, phone, message)
    select distinct new.id, new.tank_id, s.phone, left(sms_message, 150)
    from public.sms_tank_subscriptions t
    join public.sms_preferences s on s.user_id = t.user_id
    join public.profiles p on p.id = t.user_id
    where t.tank_id = new.tank_id and p.status = 'approved' and p.active = true
    on conflict (alert_id, phone) do nothing;
  return new;
end;
$$;

create or replace function public.claim_alert_sms(p_tank_id uuid)
returns setof public.sms_alert_queue
language plpgsql security definer set search_path = public as $$
begin
  update public.sms_alert_queue q
  set status = 'cancelled', completed_at = now()
  where q.tank_id = p_tank_id and q.status = 'pending'
    and not exists (
      select 1 from public.sms_tank_subscriptions t
      join public.sms_preferences s on s.user_id = t.user_id
      join public.profiles p on p.id = t.user_id
      where t.tank_id = q.tank_id and s.phone = q.phone
        and p.status = 'approved' and p.active = true
    );
  return query update public.sms_alert_queue
  set status = 'claimed', claimed_at = now()
  where id = (
    select id from public.sms_alert_queue
    where tank_id = p_tank_id and status = 'pending'
    order by created_at, id
    for update skip locked limit 1
  )
  returning *;
end;
$$;

revoke all on function public.save_sms_preferences(uuid, text, uuid[]) from public, anon, authenticated;
grant execute on function public.save_sms_preferences(uuid, text, uuid[]) to service_role;
