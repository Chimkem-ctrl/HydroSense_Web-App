\set ON_ERROR_STOP on
begin;
create type public.hydrosense_role as enum ('operator', 'manager', 'admin');
create type public.account_status as enum ('pending', 'approved', 'rejected');
create table public.profiles (
  id uuid primary key, first_name text, last_name text, email text,
  role public.hydrosense_role, status public.account_status, active boolean
);
create table public.audit_logs (user_name text, action text, detail text);
\i /tmp/hydrosense-chat-migration.sql

insert into public.profiles (id, first_name, role, status, active) values
('00000000-0000-0000-0000-000000000001', 'Operator One', 'operator', 'approved', true),
('00000000-0000-0000-0000-000000000002', 'Operator Two', 'operator', 'approved', true),
('00000000-0000-0000-0000-000000000003', 'Manager One', 'manager', 'approved', true),
('00000000-0000-0000-0000-000000000004', 'Manager Two', 'manager', 'approved', true),
('00000000-0000-0000-0000-000000000005', 'Admin One', 'admin', 'approved', true),
('00000000-0000-0000-0000-000000000006', 'Admin Two', 'admin', 'approved', true);
create temporary table private_test_ids (name text primary key, id uuid);
grant select, insert on private_test_ids to authenticated;
insert into private_test_ids select 'legacy', id from public.chat_threads
  where kind = 'team' and user_a = '00000000-0000-0000-0000-000000000001';
insert into public.chat_messages (thread_id, sender_id, body)
  select id, '00000000-0000-0000-0000-000000000005', 'Legacy message' from private_test_ids where name = 'legacy';

\i /tmp/hydrosense-private-chat-migration.sql

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
insert into private_test_ids values ('operator-admin', public.chat_open_direct('00000000-0000-0000-0000-000000000005'));
insert into private_test_ids values ('operator-manager', public.chat_open_direct('00000000-0000-0000-0000-000000000003'));
do $$
declare legacy uuid := (select id from private_test_ids where name = 'legacy');
begin
  if jsonb_array_length(public.chat_list_messages(legacy)) <> 1 then raise exception 'Owner cannot read legacy history'; end if;
  if (select entry->>'chatEnabled' from jsonb_array_elements(public.chat_list_threads()) entry where entry->>'id' = legacy::text) <> 'false' then
    raise exception 'Legacy thread is not marked read-only';
  end if;
  begin
    perform public.chat_send_message(legacy, 'Must fail');
    raise exception 'Owner can send to legacy team';
  exception when insufficient_privilege then null;
  end;
  perform public.chat_send_message((select id from private_test_ids where name = 'operator-admin'), 'Private admin message');
  perform public.chat_send_message((select id from private_test_ids where name = 'operator-manager'), 'Private manager message');
end $$;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', true);
insert into private_test_ids values ('admin-admin', public.chat_open_direct('00000000-0000-0000-0000-000000000006'));
do $$
declare legacy uuid := (select id from private_test_ids where name = 'legacy');
        direct_thread uuid := (select id from private_test_ids where name = 'operator-admin');
begin
  if jsonb_array_length(public.chat_list_messages(direct_thread)) <> 1 then raise exception 'Direct admin participant cannot read'; end if;
  if exists (select 1 from public.chat_messages where thread_id = legacy) then raise exception 'Admin can read old team history'; end if;
  begin
    perform public.chat_list_messages(legacy);
    raise exception 'Admin can access old team RPC';
  exception when insufficient_privilege then null;
  end;
  perform public.chat_send_message((select id from private_test_ids where name = 'admin-admin'), 'Private admin-to-admin');
end $$;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000006', true);
do $$
declare private_thread uuid := (select id from private_test_ids where name = 'operator-admin');
begin
  if jsonb_array_length(public.chat_list_messages((select id from private_test_ids where name = 'admin-admin'))) <> 1 then
    raise exception 'Second admin cannot read its own direct conversation';
  end if;
  if exists (select 1 from public.chat_messages where thread_id = private_thread) then raise exception 'Other admin can read direct messages'; end if;
  if exists (select 1 from public.chat_threads where id = private_thread) then raise exception 'Other admin can see direct thread'; end if;
  begin
    perform public.chat_list_messages(private_thread);
    raise exception 'Other admin can read direct RPC';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.chat_send_message(private_thread, 'Must fail');
    raise exception 'Other admin can send to direct conversation';
  exception when insufficient_privilege then null;
  end;
end $$;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', true);
do $$
declare private_thread uuid := (select id from private_test_ids where name = 'operator-manager');
begin
  if exists (select 1 from public.chat_messages where thread_id = private_thread) then raise exception 'Other manager can read direct messages'; end if;
  begin
    perform public.chat_list_messages(private_thread);
    raise exception 'Other manager can access direct RPC';
  exception when insufficient_privilege then null;
  end;
end $$;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
do $$
begin
  if exists (select 1 from public.chat_messages) then raise exception 'Other operator can read messages'; end if;
end $$;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', true);
do $$
begin
  if jsonb_array_length(public.chat_list_messages((select id from private_test_ids where name = 'operator-manager'))) <> 1 then
    raise exception 'Manager participant cannot read';
  end if;
  begin
    perform public.chat_mark_read((select id from private_test_ids where name = 'operator-admin'),
      (select id from public.chat_messages where thread_id = (select id from private_test_ids where name = 'operator-manager') limit 1));
    raise exception 'Other participant can mark direct chat read';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
insert into public.profiles (id, first_name, role, status, active)
values ('00000000-0000-0000-0000-000000000007', 'New User', 'operator', 'approved', true);
do $$
begin
  if exists (select 1 from public.chat_threads where kind = 'team' and user_a = '00000000-0000-0000-0000-000000000007') then
    raise exception 'A new shared team thread was created';
  end if;
end $$;
rollback;
