create function public.current_user_can_receive_monitoring_broadcast()
returns boolean language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    join public.tanks t on (select realtime.topic()) = 'monitoring:' || t.id::text
    where p.id = (select auth.uid()) and p.active and p.status = 'approved'
      and (p.role = 'admin' or (
        p.role in ('operator', 'manager')
        and public.monitoring_site_key(p.site) = public.monitoring_site_key(t.site)
      ))
  )
$$;
revoke all on function public.current_user_can_receive_monitoring_broadcast() from public, anon;
grant execute on function public.current_user_can_receive_monitoring_broadcast() to authenticated;

alter policy "approved users receive authorized monitoring broadcasts"
on realtime.messages
using (
  extension = 'broadcast' and public.current_user_can_receive_monitoring_broadcast()
);
