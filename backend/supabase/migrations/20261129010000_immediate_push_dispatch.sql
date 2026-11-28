create or replace function public.enqueue_alert_push() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  queued_count integer;
  dispatch_url text;
  dispatch_key text;
begin
  insert into public.push_alert_queue (alert_id, device_id, user_id)
  select new.id, d.id, d.user_id from public.push_devices d
  join public.profiles p on p.id = d.user_id
  where d.active and p.status = 'approved' and p.active;

  get diagnostics queued_count = row_count;
  if queued_count > 0 then
    begin
      select decrypted_secret into dispatch_url
      from vault.decrypted_secrets where name = 'hydrosense_push_dispatch_url';
      select decrypted_secret into dispatch_key
      from vault.decrypted_secrets where name = 'hydrosense_push_dispatch_key';

      if nullif(btrim(dispatch_url), '') is null or nullif(btrim(dispatch_key), '') is null then
        raise warning 'Immediate push dispatch is not configured; scheduled dispatch remains available.';
      else
        perform net.http_post(
          url := dispatch_url,
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-push-dispatch-key', dispatch_key
          ),
          body := '{}'::jsonb
        );
      end if;
    exception when others then
      -- Keep the alert and queue entries for the scheduled retry.
      raise warning 'Could not queue immediate push dispatch (SQLSTATE %); scheduled dispatch remains available.', sqlstate;
    end;
  end if;

  return new;
end;
$$;
