-- 065_harden_auth_and_rls_boundaries.sql
-- Hardens verified auth, RLS, and token-revocation boundaries:
--   B4: Remove caller-controlled company_domain trust from public.ensure_user_profile()
--       by storing the allowed internal email domain in server-only public.app_auth_settings.
--   B2: Fix cross-tenant public.profiles comment-author policy (045),
--       restrict public.task_dependencies reads to internal_client tasks on both ends (060),
--       and harden public.can_access_project() to require deleted_at IS NULL and fail closed
--       if public.project_users is absent.
--   B1: Revoke active public.integration_tokens inside public.admin_set_user_access() when denying access.
-- Safe and idempotent across environments.

-- ---------------------------------------------------------------------------
-- 1. Server-controlled auth settings table (B4)
--    RLS enabled with NO anon/authenticated policies — writable only by service role / DB admin.
-- ---------------------------------------------------------------------------
create table if not exists public.app_auth_settings (
  id boolean primary key default true check (id),
  company_email_domain text not null,
  updated_at timestamptz not null default now()
);

alter table public.app_auth_settings enable row level security;

revoke all on table public.app_auth_settings from public, anon, authenticated;

insert into public.app_auth_settings (id, company_email_domain)
values (true, 'standard.bio')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Harden ensure_user_profile() — ignore BOTH user_email and company_domain params (B4)
--    Keeps 2-arg signature for backward compatibility with existing RPC callers.
-- ---------------------------------------------------------------------------
create or replace function public.ensure_user_profile(
  user_email text default null,
  company_domain text default null
)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  existing public.profiles;
  profile_count integer;
  assigned_role text;
  normalized_email text;
  email_domain text;
  configured_domain text;
  invite_record public.invites;
  used_invite boolean := false;
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  -- Single source of truth: authenticated user's email in auth.users
  select lower(trim(email)) into normalized_email
  from auth.users
  where id = uid;

  if normalized_email is null or normalized_email = '' or position('@' in normalized_email) = 0 then
    raise exception 'Auth user has no valid email';
  end if;

  -- Idempotent fast path
  select * into existing from public.profiles where id = uid;
  if found then
    return existing;
  end if;

  -- Single source of truth: server-controlled company domain (never caller-supplied)
  select lower(trim(s.company_email_domain))
    into configured_domain
    from public.app_auth_settings s
   where s.id = true;

  select count(*) into profile_count from public.profiles;

  if profile_count = 0 then
    assigned_role := 'admin';
  else
    select * into invite_record
    from public.invites
    where lower(trim(email)) = normalized_email
    limit 1;

    if found then
      assigned_role := invite_record.role;
      used_invite := true;
    else
      email_domain := lower(split_part(normalized_email, '@', 2));
      if configured_domain is not null
         and configured_domain <> ''
         and email_domain = configured_domain
      then
        assigned_role := 'internal';
      else
        assigned_role := 'external';
      end if;
    end if;
  end if;

  insert into public.profiles (id, email, role)
  values (uid, normalized_email, assigned_role)
  on conflict (id) do nothing;

  select * into existing from public.profiles where id = uid;
  if not found then
    raise exception 'Could not create or load profile';
  end if;

  if used_invite then
    delete from public.invites where lower(trim(email)) = normalized_email;
  end if;

  return existing;
end;
$$;

grant execute on function public.ensure_user_profile(text, text) to authenticated;

comment on function public.ensure_user_profile(text, text) is
  'Creates profile for auth.uid() if missing. Ignores caller-supplied user_email and company_domain; reads email from auth.users and internal domain from public.app_auth_settings.';

-- ---------------------------------------------------------------------------
-- 3. Harden can_access_project() — require deleted_at IS NULL and fail closed if project_users absent (B2)
-- ---------------------------------------------------------------------------
create or replace function public.can_access_project(p_project_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_email text;
  v_has_deleted_at boolean;
  v_allowed boolean := false;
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

  -- Fail closed if project_users membership table is missing.
  if to_regclass('public.project_users') is null then
    return false;
  end if;

  select lower(trim(p.email))
    into v_email
    from public.profiles p
   where p.id = auth.uid();

  if v_email is null or v_email = '' then
    return false;
  end if;

  select exists (
    select 1
      from pg_attribute
     where attrelid = 'public.projects'::regclass
       and attname = 'deleted_at'
       and not attisdropped
  ) into v_has_deleted_at;

  if v_has_deleted_at then
    execute $q$
      select exists (
        select 1
          from public.projects pr
          join public.project_users pu on pu.project_id = pr.id
         where pr.id = $1
           and pr.deleted_at is null
           and coalesce(pr.is_shared, false) = true
           and lower(trim(pu.email)) = $2
      )
    $q$
      into v_allowed
      using p_project_id, v_email;
    return coalesce(v_allowed, false);
  end if;

  return exists (
    select 1
      from public.projects pr
      join public.project_users pu on pu.project_id = pr.id
     where pr.id = p_project_id
       and coalesce(pr.is_shared, false) = true
       and lower(trim(pu.email)) = v_email
  );
end;
$$;

grant execute on function public.can_access_project(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Fix cross-tenant profiles comment-author policy (B2)
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.comments') is not null then
    drop policy if exists "Read profiles for visible comments" on public.profiles;

    create policy "Read profiles for visible comments"
      on public.profiles for select
      to authenticated
      using (
        public.is_internal_user()
        or exists (
          select 1
            from public.comments c
            join public.tasks t on t.id = c.task_id
           where c.user_id = profiles.id
             and c.type = 'client'
             and coalesce(t.visibility_scope, 'internal_client') = 'internal_client'
             and public.can_access_project(t.project_id)
        )
      );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Fix task_dependencies RLS so internal-only tasks are never leaked (B2)
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.task_dependencies') is not null then
    drop policy if exists "Scoped users read task dependencies" on public.task_dependencies;

    create policy "Scoped users read task dependencies"
      on public.task_dependencies for select
      to authenticated
      using (
        public.is_internal_user()
        or (
          public.can_access_project(project_id)
          and exists (
            select 1
              from public.tasks pred
             where pred.id = task_dependencies.predecessor_task_id
               and coalesce(pred.visibility_scope, 'internal_client') = 'internal_client'
          )
          and exists (
            select 1
              from public.tasks succ
             where succ.id = task_dependencies.successor_task_id
               and coalesce(succ.visibility_scope, 'internal_client') = 'internal_client'
          )
        )
      );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Revoke active integration_tokens inside admin_set_user_access() on ban (B1)
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_user_access(
  target_user_id uuid,
  denied boolean
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  admin_count integer;
  target_email text;
begin
  if target_user_id is null then
    raise exception 'Target user is required';
  end if;

  if not public.is_admin() then
    raise exception 'Admin access required';
  end if;

  if auth.uid() = target_user_id then
    raise exception 'You cannot change your own account here.';
  end if;

  select email into target_email
  from auth.users
  where id = target_user_id;

  if not found then
    raise exception 'User was not found in authentication.';
  end if;

  if exists (
    select 1 from public.profiles
    where id = target_user_id and role = 'admin'
  ) then
    select count(*) into admin_count
    from public.profiles
    where role = 'admin';

    if admin_count <= 1 then
      raise exception 'Cannot remove access for the last admin.';
    end if;
  end if;

  update auth.users
  set
    banned_until = case
      when denied then now() + interval '100 years'
      else null
    end,
    raw_app_meta_data =
      coalesce(raw_app_meta_data, '{}'::jsonb)
      || jsonb_build_object('access_denied', denied)
  where id = target_user_id;

  if denied and to_regclass('public.integration_tokens') is not null then
    update public.integration_tokens
       set revoked_at = now()
     where user_id = target_user_id
       and revoked_at is null;
  end if;

  if to_regprocedure('public.write_audit_log(text,uuid,uuid,jsonb)') is not null then
    perform public.write_audit_log(
      case when denied then 'user_access_denied' else 'user_access_restored' end,
      auth.uid(),
      target_user_id,
      jsonb_build_object(
        'denied', denied,
        'target_email', target_email,
        'source', 'admin_set_user_access'
      )
    );
  end if;

  return denied;
end;
$$;

revoke all on function public.admin_set_user_access(uuid, boolean) from public;
grant execute on function public.admin_set_user_access(uuid, boolean) to authenticated;

notify pgrst, 'reload schema';
