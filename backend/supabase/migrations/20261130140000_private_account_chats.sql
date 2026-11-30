drop trigger chat_create_team_thread on public.profiles;

create or replace function public.chat_can_read(p_thread uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_user = auth.uid() and public.chat_is_eligible(p_user) and exists (
    select 1 from public.chat_threads t
    where t.id = p_thread and (
      (t.kind = 'team' and t.user_a = p_user)
      or
      (t.kind = 'direct' and p_user in (t.user_a, t.user_b)
        and (t.user_a is null or public.chat_is_eligible(t.user_a))
        and (t.user_b is null or public.chat_is_eligible(t.user_b)))
    )
  );
$$;

create or replace function public.chat_list_threads() returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.chat_is_eligible(auth.uid()) then
    raise exception 'An approved account is required.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', t.id, 'kind', t.kind, 'ownerId', t.user_a,
      'name', case when t.kind = 'team' then 'Previous HydroSense Team'
        else coalesce(nullif(trim(concat_ws(' ', peer.first_name, peer.last_name)), ''), 'Deleted user') end,
      'lastMessage', last_message.body, 'lastMessageAt', last_message.created_at,
      'createdAt', t.created_at,
      'unreadCount', (select count(*) from public.chat_messages m
        where m.thread_id = t.id and m.sender_id is distinct from auth.uid()
          and m.created_at > coalesce(receipt.read_at, '-infinity'::timestamptz)),
      'chatEnabled', actor.chat_enabled and t.kind = 'direct'
    ) order by coalesce(last_message.created_at, t.created_at) desc, t.id)
    from public.chat_threads t
    join public.profiles actor on actor.id = auth.uid()
    left join public.profiles peer on peer.id = case when t.user_a = auth.uid() then t.user_b else t.user_a end
    left join public.chat_read_receipts receipt on receipt.thread_id = t.id and receipt.user_id = auth.uid()
    left join lateral (select body, created_at from public.chat_messages m
      where m.thread_id = t.id order by m.created_at desc, m.id desc limit 1) last_message on true
    where public.chat_can_read(t.id, auth.uid())
      and (t.kind <> 'team' or last_message.created_at is not null)
  ), '[]'::jsonb);
end;
$$;

create or replace function public.chat_open_direct(p_user uuid) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare result uuid;
begin
  perform id from public.profiles where id in (auth.uid(), p_user) order by id for share;
  if not public.chat_is_eligible(auth.uid()) or not public.chat_is_eligible(p_user) or p_user = auth.uid() then
    raise exception 'Contact is not available.' using errcode = '42501';
  end if;
  insert into public.chat_threads (kind, user_a, user_b)
  values ('direct', least(auth.uid(), p_user), greatest(auth.uid(), p_user))
  on conflict (least(user_a, user_b), greatest(user_a, user_b))
    where kind = 'direct' and user_a is not null and user_b is not null
  do update set kind = excluded.kind returning id into result;
  return result;
end;
$$;

create or replace function public.chat_send_message(p_thread uuid, p_body text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare t public.chat_threads%rowtype; sender public.profiles%rowtype; result uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text, 0));
  if not public.chat_can_read(p_thread, auth.uid()) then
    raise exception 'Conversation not found.' using errcode = '42501';
  end if;
  select * into t from public.chat_threads where id = p_thread;
  perform id from public.profiles where id in (auth.uid(), t.user_a, t.user_b) order by id for share;
  select * into sender from public.profiles where id = auth.uid();
  if not public.chat_is_eligible(auth.uid()) or not coalesce(sender.chat_enabled, false) then
    raise exception 'Chat sending is disabled or your account is not eligible.' using errcode = '42501';
  end if;
  if p_body is null or char_length(p_body) > 600 or char_length(btrim(p_body)) < 1 or p_body !~ '[^[:space:]]' then
    raise exception 'Messages must contain between 1 and 600 characters.' using errcode = '22023';
  end if;
  if not public.chat_can_read(p_thread, auth.uid()) then
    raise exception 'Conversation not found.' using errcode = '42501';
  end if;
  select * into t from public.chat_threads where id = p_thread for share;
  if not public.chat_can_read(p_thread, auth.uid()) then
    raise exception 'Conversation not found.' using errcode = '42501';
  end if;
  if t.kind <> 'direct' then
    raise exception 'Previous Team conversations are read-only.' using errcode = '42501';
  end if;
  if t.user_a is null or t.user_b is null then
    raise exception 'The recipient is unavailable.' using errcode = '42501';
  end if;
  if (select count(*) from public.chat_messages where sender_id = auth.uid()
      and created_at > clock_timestamp() - interval '1 minute') >= 20 then
    raise exception 'Message rate limit exceeded. Try again shortly.' using errcode = 'P0001';
  end if;
  insert into public.chat_messages(thread_id, sender_id, body)
    values (p_thread, auth.uid(), btrim(p_body)) returning id into result;
  return result;
end;
$$;
