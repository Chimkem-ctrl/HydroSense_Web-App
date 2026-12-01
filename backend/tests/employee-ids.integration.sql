\set ON_ERROR_STOP on
begin;
create type public.hydrosense_role as enum ('operator', 'manager', 'admin');
create type public.account_status as enum ('pending', 'approved', 'rejected');
create table public.profiles (
  id integer primary key,
  role public.hydrosense_role,
  status public.account_status not null,
  employee_id text,
  chat_enabled boolean not null default true
);
insert into public.profiles values
  (1, 'manager', 'approved', 'MN-99', true),
  (2, 'admin', 'approved', 'AD-07', false),
  (3, null, 'pending', null, false),
  (4, null, 'pending', null, false),
  (5, null, 'pending', 'OP-02', true),
  (6, null, 'pending', null, true);
\ir ../supabase/migrations/20261201010000_employee_ids_admin_chat.sql

update public.profiles set status = 'approved', role = 'manager' where id = 3;
update public.profiles set status = 'approved', role = 'admin' where id = 4;
update public.profiles set status = 'approved', role = 'operator' where id = 5;
delete from public.profiles where id = 3;
update public.profiles set status = 'approved', role = 'manager' where id = 6;

do $$
begin
  if (select employee_id from public.profiles where id = 4) <> 'AD-08'
    or (select employee_id from public.profiles where id = 5) <> 'OP-03'
    or (select employee_id from public.profiles where id = 6) <> 'MN-101'
    or not (select chat_enabled from public.profiles where id = 2)
    or not (select chat_enabled from public.profiles where id = 4) then
    raise exception 'Employee ID or administrator chat invariant failed';
  end if;
  begin
    update public.profiles set chat_enabled = false where id = 4;
    raise exception 'Administrator chat was disabled';
  exception when check_violation then null;
  end;
end $$;
rollback;
