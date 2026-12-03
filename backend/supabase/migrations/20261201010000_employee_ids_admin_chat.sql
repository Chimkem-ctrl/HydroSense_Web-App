create table public.employee_id_counters (
  prefix text primary key,
  last_value bigint not null
);

revoke all on public.employee_id_counters from public, anon, authenticated;

insert into public.employee_id_counters (prefix, last_value)
select prefix, coalesce(max(substring(trim(employee_id) from 4)::bigint), 0)
from (values ('AD'), ('MN'), ('OP')) as prefixes(prefix)
left join public.profiles on upper(trim(employee_id)) ~ ('^' || prefix || '-[0-9]+$')
group by prefix;

create function public.assign_approved_employee_id() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  id_prefix text;
  next_id bigint;
begin
  if new.status = 'approved' and old.status = 'pending' then
    id_prefix := case new.role when 'admin' then 'AD' when 'manager' then 'MN' when 'operator' then 'OP' end;
    if id_prefix is null then
      raise exception 'An approval role is required.' using errcode = '22023';
    end if;
    update public.employee_id_counters
      set last_value = greatest(last_value, coalesce((
        select max(substring(trim(employee_id) from 4)::bigint)
        from public.profiles
        where upper(trim(employee_id)) ~ ('^' || id_prefix || '-[0-9]+$')
      ), 0)) + 1
      where prefix = id_prefix returning last_value into next_id;
    new.employee_id := id_prefix || '-' || lpad(next_id::text, greatest(2, length(next_id::text)), '0');
  end if;
  if new.role = 'admin' and old.role is distinct from 'admin' then
    new.chat_enabled := true;
  end if;
  return new;
end;
$$;

create trigger assign_approved_employee_id
before update of status, role on public.profiles
for each row execute function public.assign_approved_employee_id();

update public.profiles set chat_enabled = true where role = 'admin' and not chat_enabled;
alter table public.profiles add constraint admin_chat_always_enabled
  check (role is distinct from 'admin' or chat_enabled);
