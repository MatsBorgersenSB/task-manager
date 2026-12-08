-- Consolidated idempotent catch-up repair script for production Supabase (albelxghvdxwooskyzfe).
-- Applies ONLY the missing schema objects verified by live OpenAPI / PostgREST audit on 2026-11-27:
--   1. 003 / 004 / 053: invites, audit_logs, write_audit_log, admin_count,
--      admin_update_user_role, admin_create_invite, admin_update_user_email
--   2. 017: conversation_participants.last_read_at
--   3. 020: ensure_chat_participants + messages Realtime publication check
--   4. 050: profiles.(display_name, last_login_at, last_activity_at), user_login_sessions + RPCs
--   5. 052: project_activity / user_notifications / comments attribution columns
--   6. 057: project_buckets, project_board_labels, tasks.(bucket_id, board_label_ids)
--   7. 060 + 062: can_access_project, hardened tasks/dependencies/templates RLS,
--      tasks.execution_rank, guard_external_task_update trigger
--
-- Safe to re-run in the Supabase SQL Editor. Does NOT modify profiles RLS from 045
-- or ensure_user_profile.

-- ===========================================================================
-- 0. Ensure security-definer role helpers exist
-- ===========================================================================
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and role = 'admin'
  );
$$;

grant execute on function public.is_admin() to authenticated;

create or replace function public.is_internal_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and role in ('admin', 'internal')
  );
$$;

grant execute on function public.is_internal_user() to authenticated;

-- ===========================================================================
-- 1. Admin invites, audit_logs & admin user RPCs (003 / 004 / 053)
-- ===========================================================================
create table if not exists public.invites (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  role text not null check (role in ('admin', 'internal', 'external')),
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.invites enable row level security;

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  action text not null,
  user_id uuid references auth.users (id) on delete set null,
  target_id uuid,
  actor_user_id uuid references auth.users (id) on delete set null,
  target_user_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.audit_logs
  add column if not exists actor_user_id uuid references auth.users (id) on delete set null;
alter table public.audit_logs
  add column if not exists target_user_id uuid;
alter table public.audit_logs
  add column if not exists metadata jsonb not null default '{}'::jsonb;

alter table public.audit_logs enable row level security;

create index if not exists profiles_email_idx on public.profiles (email);
create index if not exists profiles_role_idx on public.profiles (role);
create index if not exists audit_logs_created_at_idx on public.audit_logs (created_at desc);

revoke insert, update, delete on public.invites from anon, authenticated;
revoke insert, update, delete on public.audit_logs from anon, authenticated;
grant select on public.invites to authenticated;
grant select on public.audit_logs to authenticated;

drop policy if exists "Admins can read invites" on public.invites;
drop policy if exists "Admins can manage invites" on public.invites;
create policy "Admins can read invites"
  on public.invites for select
  to authenticated
  using (public.is_admin());

drop policy if exists "Admins can read audit logs" on public.audit_logs;
create policy "Admins can read audit logs"
  on public.audit_logs for select
  to authenticated
  using (public.is_admin());

create or replace function public.write_audit_log(
  p_action text,
  p_actor_user_id uuid,
  p_target_user_id uuid default null,
  p_metadata jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.audit_logs (
    action,
    actor_user_id,
    target_user_id,
    metadata,
    user_id,
    target_id
  )
  values (
    p_action,
    p_actor_user_id,
    p_target_user_id,
    coalesce(p_metadata, '{}'::jsonb),
    p_actor_user_id,
    p_target_user_id
  );
end;
$$;

revoke all on function public.write_audit_log(text, uuid, uuid, jsonb) from public;
revoke all on function public.write_audit_log(text, uuid, uuid, jsonb) from anon;
revoke all on function public.write_audit_log(text, uuid, uuid, jsonb) from authenticated;

create or replace function public.admin_count()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer from public.profiles where role = 'admin';
$$;

revoke all on function public.admin_count() from public;
grant execute on function public.admin_count() to authenticated;

create or replace function public.admin_update_user_role(
  target_user_id uuid,
  new_role text
)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  updated public.profiles;
  old_role text;
  admins_remaining integer;
  meta jsonb;
begin
  if target_user_id is null then
    raise exception 'Target user is required';
  end if;

  if not public.is_admin() then
    perform public.write_audit_log(
      'role_change_denied',
      auth.uid(),
      target_user_id,
      jsonb_build_object('reason', 'not_admin', 'attempted_role', new_role)
    );
    raise exception 'Admin access required';
  end if;

  if auth.uid() = target_user_id then
    perform public.write_audit_log(
      'role_change_denied',
      auth.uid(),
      target_user_id,
      jsonb_build_object('reason', 'self_change', 'attempted_role', new_role)
    );
    raise exception 'You cannot change your own role';
  end if;

  if new_role is null or new_role not in ('admin', 'internal', 'external') then
    perform public.write_audit_log(
      'role_change_denied',
      auth.uid(),
      target_user_id,
      jsonb_build_object('reason', 'invalid_role', 'attempted_role', new_role)
    );
    raise exception 'Invalid role: %', coalesce(new_role, 'null');
  end if;

  select role into old_role from public.profiles where id = target_user_id;
  if not found then
    perform public.write_audit_log(
      'role_change_denied',
      auth.uid(),
      target_user_id,
      jsonb_build_object('reason', 'user_not_found', 'attempted_role', new_role)
    );
    raise exception 'User not found';
  end if;

  if old_role = new_role then
    select * into updated from public.profiles where id = target_user_id;
    return updated;
  end if;

  if old_role = 'admin' and new_role <> 'admin' then
    select public.admin_count() into admins_remaining;
    if admins_remaining <= 1 then
      perform public.write_audit_log(
        'role_change_denied',
        auth.uid(),
        target_user_id,
        jsonb_build_object('reason', 'last_admin', 'attempted_role', new_role)
      );
      raise exception 'Cannot remove the last admin';
    end if;
  end if;

  update public.profiles
  set role = new_role
  where id = target_user_id
  returning * into updated;

  meta := jsonb_build_object(
    'old_role', old_role,
    'new_role', new_role,
    'target_email', updated.email
  );

  perform public.write_audit_log('role_change', auth.uid(), target_user_id, meta);

  return updated;
end;
$$;

grant execute on function public.admin_update_user_role(uuid, text) to authenticated;

create or replace function public.admin_create_invite(
  invite_email text,
  invite_role text
)
returns public.invites
language plpgsql
security definer
set search_path = public
as $$
declare
  normalized_email text := lower(trim(invite_email));
  result public.invites;
  existing_profile public.profiles;
  is_update boolean := false;
  meta jsonb;
begin
  if not public.is_admin() then
    perform public.write_audit_log(
      'invite_denied',
      auth.uid(),
      null,
      jsonb_build_object('reason', 'not_admin', 'email', invite_email, 'role', invite_role)
    );
    raise exception 'Admin access required';
  end if;

  if normalized_email is null or normalized_email = '' or position('@' in normalized_email) = 0 then
    perform public.write_audit_log(
      'invite_denied',
      auth.uid(),
      null,
      jsonb_build_object('reason', 'invalid_email', 'email', invite_email)
    );
    raise exception 'Valid email is required';
  end if;

  if invite_role is null or invite_role not in ('admin', 'internal', 'external') then
    perform public.write_audit_log(
      'invite_denied',
      auth.uid(),
      null,
      jsonb_build_object('reason', 'invalid_role', 'email', normalized_email, 'role', invite_role)
    );
    raise exception 'Invalid role: %', coalesce(invite_role, 'null');
  end if;

  select * into existing_profile
  from public.profiles
  where email = normalized_email;

  if found then
    perform public.write_audit_log(
      'invite_denied',
      auth.uid(),
      existing_profile.id,
      jsonb_build_object('reason', 'already_registered', 'email', normalized_email)
    );
    raise exception 'User already registered with this email';
  end if;

  select exists(select 1 from public.invites where email = normalized_email) into is_update;

  insert into public.invites (email, role, invited_by)
  values (normalized_email, invite_role, auth.uid())
  on conflict (email) do update set
    role = excluded.role,
    invited_by = excluded.invited_by,
    created_at = now()
  returning * into result;

  meta := jsonb_build_object(
    'email', normalized_email,
    'role', invite_role,
    'updated_existing', is_update
  );

  perform public.write_audit_log(
    case when is_update then 'invite_updated' else 'invite_created' end,
    auth.uid(),
    result.id,
    meta
  );

  return result;
end;
$$;

grant execute on function public.admin_create_invite(text, text) to authenticated;

create or replace function public.admin_update_user_email(
  target_user_id uuid,
  new_email text
)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  normalized_new text := lower(trim(new_email));
  old_email text;
  updated public.profiles;
  conflict_profile uuid;
begin
  if target_user_id is null then
    raise exception 'Target user is required';
  end if;

  if not public.is_admin() then
    perform public.write_audit_log(
      'email_change_denied',
      auth.uid(),
      target_user_id,
      jsonb_build_object('reason', 'not_admin', 'attempted_email', new_email)
    );
    raise exception 'Admin access required';
  end if;

  if auth.uid() = target_user_id then
    perform public.write_audit_log(
      'email_change_denied',
      auth.uid(),
      target_user_id,
      jsonb_build_object('reason', 'self_change', 'attempted_email', new_email)
    );
    raise exception 'You cannot change your own email here. Use account settings or contact support.';
  end if;

  if normalized_new is null
    or normalized_new = ''
    or position('@' in normalized_new) = 0
    or position('.' in split_part(normalized_new, '@', 2)) = 0 then
    perform public.write_audit_log(
      'email_change_denied',
      auth.uid(),
      target_user_id,
      jsonb_build_object('reason', 'invalid_email', 'attempted_email', new_email)
    );
    raise exception 'Valid email is required';
  end if;

  select email into old_email
  from public.profiles
  where id = target_user_id;

  if not found then
    perform public.write_audit_log(
      'email_change_denied',
      auth.uid(),
      target_user_id,
      jsonb_build_object('reason', 'user_not_found', 'attempted_email', normalized_new)
    );
    raise exception 'User not found';
  end if;

  if lower(trim(old_email)) = normalized_new then
    select * into updated from public.profiles where id = target_user_id;
    return updated;
  end if;

  select id into conflict_profile
  from public.profiles
  where lower(email) = normalized_new
    and id <> target_user_id
  limit 1;

  if conflict_profile is not null then
    perform public.write_audit_log(
      'email_change_denied',
      auth.uid(),
      target_user_id,
      jsonb_build_object(
        'reason', 'email_taken',
        'attempted_email', normalized_new,
        'conflict_profile_id', conflict_profile
      )
    );
    raise exception 'Another user already uses this email';
  end if;

  update public.profiles
  set email = normalized_new
  where id = target_user_id
  returning * into updated;

  update public.project_users
  set email = normalized_new
  where lower(email) = lower(old_email);

  update public.invites
  set email = normalized_new
  where lower(email) = lower(old_email);

  update public.tasks
  set updated_by = normalized_new
  where lower(trim(updated_by)) = lower(trim(old_email));

  update public.audit_logs
  set metadata = jsonb_set(metadata, '{target_email}', to_jsonb(normalized_new))
  where metadata->>'target_email' = old_email;

  update public.audit_logs
  set metadata = jsonb_set(metadata, '{email}', to_jsonb(normalized_new))
  where metadata->>'email' = old_email;

  perform public.write_audit_log(
    'email_change',
    auth.uid(),
    target_user_id,
    jsonb_build_object(
      'old_email', old_email,
      'new_email', normalized_new
    )
  );

  return updated;
end;
$$;

grant execute on function public.admin_update_user_email(uuid, text) to authenticated;

-- ===========================================================================
-- 2. Chat unread tracking (017) & participant helper RPC (020)
-- ===========================================================================
alter table public.conversation_participants
  add column if not exists last_read_at timestamptz;

create index if not exists conversation_participants_last_read_at_idx
  on public.conversation_participants (user_id, conversation_id, last_read_at);

drop policy if exists "Allow users to update their read state" on public.conversation_participants;
create policy "Allow users to update their read state"
  on public.conversation_participants
  for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, insert, update on public.conversation_participants to authenticated;

create or replace function public.ensure_chat_participants(
  p_conversation_id uuid,
  p_user_ids uuid[] default '{}'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  participant uuid;
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  if p_conversation_id is null then
    raise exception 'conversation_id is required';
  end if;

  if not exists (
    select 1 from public.conversations c where c.id = p_conversation_id
  ) then
    raise exception 'Conversation not found';
  end if;

  foreach participant in array coalesce(p_user_ids, '{}'::uuid[]) loop
    if participant is null then
      continue;
    end if;

    insert into public.conversation_participants (conversation_id, user_id)
    values (p_conversation_id, participant)
    on conflict do nothing;
  end loop;
end;
$$;

grant execute on function public.ensure_chat_participants(uuid, uuid[]) to authenticated;

alter table public.messages replica identity full;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;

-- ===========================================================================
-- 3. User Access & Login Intelligence Center (050)
-- ===========================================================================
alter table public.profiles
  add column if not exists last_login_at timestamptz,
  add column if not exists last_activity_at timestamptz,
  add column if not exists display_name text;

create table if not exists public.user_login_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  login_at timestamptz not null default now(),
  logout_at timestamptz,
  session_duration_seconds integer,
  auth_provider text,
  ip_address text,
  user_agent text,
  device_type text,
  browser text,
  platform text,
  is_suspicious boolean not null default false,
  suspicion_reason text,
  created_at timestamptz not null default now(),
  constraint user_login_sessions_duration_nonneg
    check (session_duration_seconds is null or session_duration_seconds >= 0)
);

create index if not exists idx_user_login_sessions_user_login
  on public.user_login_sessions (user_id, login_at desc);

create index if not exists idx_user_login_sessions_suspicious
  on public.user_login_sessions (is_suspicious, login_at desc)
  where is_suspicious = true;

alter table public.user_login_sessions enable row level security;

drop policy if exists "Users can insert own login sessions" on public.user_login_sessions;
create policy "Users can insert own login sessions"
  on public.user_login_sessions for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "Users can update own login sessions" on public.user_login_sessions;
create policy "Users can update own login sessions"
  on public.user_login_sessions for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "Admins can read all login sessions" on public.user_login_sessions;
create policy "Admins can read all login sessions"
  on public.user_login_sessions for select to authenticated
  using (public.is_admin());

create or replace function public.record_user_login(
  p_auth_provider text default 'email',
  p_ip_address text default null,
  p_user_agent text default null,
  p_device_type text default null,
  p_browser text default null,
  p_platform text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
  v_session_id uuid;
  v_suspicious boolean := false;
  v_reason text := null;
  v_known_device boolean;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select exists (
    select 1
    from public.user_login_sessions s
    where s.user_id = v_user_id
      and coalesce(s.browser, '') = coalesce(p_browser, '')
      and coalesce(s.platform, '') = coalesce(p_platform, '')
      and coalesce(s.device_type, '') = coalesce(p_device_type, '')
    limit 1
  ) into v_known_device;

  if not v_known_device and exists (
    select 1 from public.user_login_sessions where user_id = v_user_id limit 1
  ) then
    v_suspicious := true;
    v_reason := 'Sign-in from new device or browser';
  end if;

  insert into public.user_login_sessions (
    user_id, auth_provider, ip_address, user_agent,
    device_type, browser, platform, is_suspicious, suspicion_reason
  )
  values (
    v_user_id, nullif(trim(p_auth_provider), ''), nullif(trim(p_ip_address), ''),
    nullif(trim(p_user_agent), ''), nullif(trim(p_device_type), ''),
    nullif(trim(p_browser), ''), nullif(trim(p_platform), ''),
    v_suspicious, v_reason
  )
  returning id into v_session_id;

  update public.profiles
  set
    last_login_at = now(),
    last_activity_at = now()
  where id = v_user_id;

  return v_session_id;
end;
$$;

create or replace function public.record_user_activity()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return;
  end if;

  update public.profiles
  set last_activity_at = now()
  where id = auth.uid();
end;
$$;

create or replace function public.end_user_login_session(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return;
  end if;

  update public.user_login_sessions
  set
    logout_at = now(),
    session_duration_seconds = greatest(
      0,
      extract(epoch from (now() - login_at))::integer
    )
  where id = p_session_id
    and user_id = auth.uid()
    and logout_at is null;
end;
$$;

create or replace function public.admin_get_access_directory()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.email), '[]'::jsonb)
  into v_result
  from (
    select
      p.id,
      p.email,
      p.role,
      p.created_at,
      p.last_login_at,
      p.last_activity_at,
      coalesce(p.display_name, split_part(p.email, '@', 1)) as display_name,
      (
        select count(*)::int
        from public.project_users pu
        where lower(pu.email) = lower(p.email)
      ) as projects_assigned,
      (
        select count(distinct pu.project_id)::int
        from public.project_users pu
        join public.projects pr on pr.id = pu.project_id
        where lower(pu.email) = lower(p.email)
          and pr.is_shared = true
      ) as projects_shared,
      (
        select count(*)::int
        from public.user_login_sessions s
        where s.user_id = p.id
      ) as login_count,
      (
        select count(*)::int
        from public.user_login_sessions s
        where s.user_id = p.id and s.is_suspicious = true
      ) as suspicious_login_count
    from public.profiles p
  ) t;

  return v_result;
end;
$$;

create or replace function public.admin_get_user_access_detail(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile jsonb;
  v_sessions jsonb;
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;

  select to_jsonb(t) into v_profile
  from (
    select
      p.id,
      p.email,
      p.role,
      p.created_at,
      p.last_login_at,
      p.last_activity_at,
      coalesce(p.display_name, split_part(p.email, '@', 1)) as display_name,
      (
        select count(*)::int from public.project_users pu
        where lower(pu.email) = lower(p.email)
      ) as projects_assigned,
      (
        select count(distinct pu.project_id)::int
        from public.project_users pu
        join public.projects pr on pr.id = pu.project_id
        where lower(pu.email) = lower(p.email) and pr.is_shared = true
      ) as projects_shared
    from public.profiles p
    where p.id = p_user_id
  ) t;

  if v_profile is null then
    return null;
  end if;

  select coalesce(jsonb_agg(to_jsonb(s) order by s.login_at desc), '[]'::jsonb)
  into v_sessions
  from (
    select
      id, login_at, logout_at, session_duration_seconds,
      auth_provider, ip_address, user_agent, device_type,
      browser, platform, is_suspicious, suspicion_reason
    from public.user_login_sessions
    where user_id = p_user_id
    order by login_at desc
    limit 100
  ) s;

  return jsonb_build_object('profile', v_profile, 'sessions', v_sessions);
end;
$$;

create or replace function public.admin_get_recent_suspicious_logins(p_limit integer default 25)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;

  return (
    select coalesce(jsonb_agg(to_jsonb(t) order by t.login_at desc), '[]'::jsonb)
    from (
      select
        s.id,
        s.user_id,
        p.email,
        s.login_at,
        s.auth_provider,
        s.ip_address,
        s.browser,
        s.platform,
        s.device_type,
        s.suspicion_reason
      from public.user_login_sessions s
      join public.profiles p on p.id = s.user_id
      where s.is_suspicious = true
      order by s.login_at desc
      limit greatest(1, least(p_limit, 100))
    ) t
  );
end;
$$;

grant execute on function public.record_user_login(text, text, text, text, text, text) to authenticated;
grant execute on function public.record_user_activity() to authenticated;
grant execute on function public.end_user_login_session(uuid) to authenticated;
grant execute on function public.admin_get_access_directory() to authenticated;
grant execute on function public.admin_get_user_access_detail(uuid) to authenticated;
grant execute on function public.admin_get_recent_suspicious_logins(integer) to authenticated;

-- ===========================================================================
-- 4. Activity, notification & comment attribution columns (052)
-- ===========================================================================
alter table public.project_activity
  add column if not exists updated_by uuid references auth.users(id) on delete set null,
  add column if not exists updated_at timestamptz;

alter table public.user_notifications
  add column if not exists actor_user_id uuid references auth.users(id) on delete set null,
  add column if not exists event_type text;

create index if not exists user_notifications_actor_user_id_idx
  on public.user_notifications (actor_user_id)
  where actor_user_id is not null;

alter table public.comments
  add column if not exists updated_by uuid references auth.users(id) on delete set null,
  add column if not exists updated_at timestamptz;

-- ===========================================================================
-- 5. Board buckets & labels (057)
-- ===========================================================================
create table if not exists public.project_buckets (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  name text not null check (char_length(trim(name)) > 0),
  position integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists project_buckets_project_position_idx
  on public.project_buckets (project_id, position, created_at);

alter table public.project_buckets enable row level security;

drop policy if exists "Internal users manage project_buckets" on public.project_buckets;
create policy "Internal users manage project_buckets"
  on public.project_buckets for all
  to authenticated
  using (public.is_internal_user())
  with check (public.is_internal_user());

drop policy if exists "Authenticated users read project_buckets" on public.project_buckets;
create policy "Authenticated users read project_buckets"
  on public.project_buckets for select
  to authenticated
  using (true);

create table if not exists public.project_board_labels (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  name text not null check (char_length(trim(name)) > 0),
  color text not null default 'rose',
  position integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists project_board_labels_project_position_idx
  on public.project_board_labels (project_id, position, created_at);

alter table public.project_board_labels enable row level security;

drop policy if exists "Internal users manage project_board_labels" on public.project_board_labels;
create policy "Internal users manage project_board_labels"
  on public.project_board_labels for all
  to authenticated
  using (public.is_internal_user())
  with check (public.is_internal_user());

drop policy if exists "Authenticated users read project_board_labels" on public.project_board_labels;
create policy "Authenticated users read project_board_labels"
  on public.project_board_labels for select
  to authenticated
  using (true);

alter table public.tasks
  add column if not exists bucket_id uuid references public.project_buckets (id) on delete set null;

alter table public.tasks
  add column if not exists board_label_ids uuid[] not null default '{}'::uuid[];

create index if not exists tasks_bucket_id_idx
  on public.tasks (bucket_id);

create index if not exists tasks_board_label_ids_idx
  on public.tasks using gin (board_label_ids);

insert into public.project_buckets (project_id, name, position)
select p.id, v.name, v.position
from public.projects p
cross join (
  values
    ('To do', 0),
    ('In progress', 1),
    ('Done', 2)
) as v(name, position)
where not exists (
  select 1 from public.project_buckets b where b.project_id = p.id
);

insert into public.project_board_labels (project_id, name, color, position)
select p.id, v.name, v.color, v.position
from public.projects p
cross join (
  values
    ('Urgent', 'rose', 0),
    ('Important', 'amber', 1),
    ('Waiting', 'sky', 2),
    ('Blocked', 'violet', 3)
) as v(name, color, position)
where not exists (
  select 1 from public.project_board_labels l where l.project_id = p.id
);

-- ===========================================================================
-- 6. Hardened RLS (060) + Internal execution rank (062)
-- ===========================================================================
create or replace function public.can_access_project(p_project_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_email text;
begin
  if auth.uid() is null then
    return false;
  end if;

  if public.is_internal_user() then
    return true;
  end if;

  if p_project_id is null then
    return false;
  end if;

  select lower(trim(p.email))
    into v_email
    from public.profiles p
   where p.id = auth.uid();

  if v_email is null or v_email = '' then
    return false;
  end if;

  if to_regclass('public.project_users') is not null then
    return exists (
      select 1
        from public.projects pr
        join public.project_users pu on pu.project_id = pr.id
       where pr.id = p_project_id
         and coalesce(pr.is_shared, false) = true
         and lower(trim(pu.email)) = v_email
    );
  end if;

  return exists (
    select 1
      from public.projects pr
     where pr.id = p_project_id
       and coalesce(pr.is_shared, false) = true
  );
end;
$$;

grant execute on function public.can_access_project(uuid) to authenticated;

alter table public.tasks enable row level security;

drop policy if exists "Authenticated users can read tasks" on public.tasks;
drop policy if exists "Authenticated users can insert tasks" on public.tasks;
drop policy if exists "Authenticated users can update tasks" on public.tasks;
drop policy if exists "Authenticated users can delete tasks" on public.tasks;
drop policy if exists "Scoped users can read tasks" on public.tasks;
drop policy if exists "Scoped users can insert tasks" on public.tasks;
drop policy if exists "Scoped users can update tasks" on public.tasks;
drop policy if exists "Internal users can delete tasks" on public.tasks;

create policy "Scoped users can read tasks"
  on public.tasks for select
  to authenticated
  using (
    public.is_internal_user()
    or (
      coalesce(visibility_scope, 'internal_client') = 'internal_client'
      and public.can_access_project(project_id)
    )
  );

create policy "Scoped users can insert tasks"
  on public.tasks for insert
  to authenticated
  with check (
    public.is_internal_user()
    or (
      coalesce(visibility_scope, 'internal_client') = 'internal_client'
      and public.can_access_project(project_id)
    )
  );

create policy "Scoped users can update tasks"
  on public.tasks for update
  to authenticated
  using (
    public.is_internal_user()
    or (
      coalesce(visibility_scope, 'internal_client') = 'internal_client'
      and public.can_access_project(project_id)
    )
  )
  with check (
    public.is_internal_user()
    or (
      coalesce(visibility_scope, 'internal_client') = 'internal_client'
      and public.can_access_project(project_id)
    )
  );

create policy "Internal users can delete tasks"
  on public.tasks for delete
  to authenticated
  using (public.is_internal_user());

alter table public.tasks
  add column if not exists execution_rank integer;

comment on column public.tasks.execution_rank is
  'Internal sibling execution order. Null means the task has not been placed. Lower numbers run first.';

create index if not exists tasks_execution_rank_idx
  on public.tasks (project_id, parent_task_id, execution_rank);

create or replace function public.guard_external_task_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_internal_user() or auth.uid() is null then
    return new;
  end if;

  if new.execution_rank is distinct from old.execution_rank
     or new.sb_status is distinct from old.sb_status
     or new.sb_owner is distinct from old.sb_owner
     or new.sb_note is distinct from old.sb_note
     or new.response_sb is distinct from old.response_sb
     or new.risk is distinct from old.risk
     or new.risk_comment is distinct from old.risk_comment
     or new.visibility_scope is distinct from old.visibility_scope
     or new.project_id is distinct from old.project_id
  then
    raise exception 'External client accounts cannot modify Standard Bio internal fields.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_external_task_update on public.tasks;
create trigger trg_guard_external_task_update
  before update on public.tasks
  for each row
  execute function public.guard_external_task_update();

do $$
begin
  if to_regclass('public.task_dependencies') is not null then
    alter table public.task_dependencies enable row level security;

    drop policy if exists "Authenticated users can read task dependencies" on public.task_dependencies;
    drop policy if exists "Authenticated users can manage task dependencies" on public.task_dependencies;
    drop policy if exists "Scoped users read task dependencies" on public.task_dependencies;
    drop policy if exists "Internal users manage task dependencies" on public.task_dependencies;

    create policy "Scoped users read task dependencies"
      on public.task_dependencies for select
      to authenticated
      using (public.can_access_project(project_id));

    create policy "Internal users manage task dependencies"
      on public.task_dependencies for all
      to authenticated
      using (public.is_internal_user())
      with check (public.is_internal_user());
  end if;

  if to_regclass('public.project_templates') is not null then
    alter table public.project_templates enable row level security;

    drop policy if exists "Authenticated users can read project templates" on public.project_templates;
    drop policy if exists "Authenticated users can manage project templates" on public.project_templates;
    drop policy if exists "Internal users read project templates" on public.project_templates;
    drop policy if exists "Internal users manage project templates" on public.project_templates;

    create policy "Internal users read project templates"
      on public.project_templates for select
      to authenticated
      using (public.is_internal_user());

    create policy "Internal users manage project templates"
      on public.project_templates for all
      to authenticated
      using (public.is_internal_user())
      with check (public.is_internal_user());
  end if;

  if to_regclass('public.project_template_tasks') is not null then
    alter table public.project_template_tasks enable row level security;

    drop policy if exists "Authenticated users can read template tasks" on public.project_template_tasks;
    drop policy if exists "Authenticated users can manage template tasks" on public.project_template_tasks;
    drop policy if exists "Internal users read template tasks" on public.project_template_tasks;
    drop policy if exists "Internal users manage template tasks" on public.project_template_tasks;

    create policy "Internal users read template tasks"
      on public.project_template_tasks for select
      to authenticated
      using (public.is_internal_user());

    create policy "Internal users manage template tasks"
      on public.project_template_tasks for all
      to authenticated
      using (public.is_internal_user())
      with check (public.is_internal_user());
  end if;

  if to_regclass('public.project_template_task_dependencies') is not null then
    alter table public.project_template_task_dependencies enable row level security;

    drop policy if exists "Authenticated users can read template dependencies" on public.project_template_task_dependencies;
    drop policy if exists "Authenticated users can manage template dependencies" on public.project_template_task_dependencies;
    drop policy if exists "Internal users read template dependencies" on public.project_template_task_dependencies;
    drop policy if exists "Internal users manage template dependencies" on public.project_template_task_dependencies;

    create policy "Internal users read template dependencies"
      on public.project_template_task_dependencies for select
      to authenticated
      using (public.is_internal_user());

    create policy "Internal users manage template dependencies"
      on public.project_template_task_dependencies for all
      to authenticated
      using (public.is_internal_user())
      with check (public.is_internal_user());
  end if;
end $$;

-- ===========================================================================
-- 7. Reload PostgREST schema cache
-- ===========================================================================
notify pgrst, 'reload schema';
