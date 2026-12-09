-- 066_database_enforced_client_tasks_boundary.sql
-- Database-enforced column & write isolation for external client users on public.tasks (B3):
--   1. Adds SECURITY DEFINER helper public.is_client_visible_task(uuid) so cross-table RLS
--      policies (profiles, task_dependencies, activity_logs, comments) remain fast, tenant-scoped,
--      and compatible with internal-only public.tasks RLS.
--   2. Locks direct public.tasks SELECT/INSERT/UPDATE/DELETE RLS strictly to public.is_internal_user()
--      so external JWT holders can never read SB-internal columns via direct PostgREST queries.
--   3. Upgrades guard_external_task_update() to a defense-in-depth BEFORE INSERT OR UPDATE
--      default-deny JSONB allowlist trigger (trg_guard_external_task_write).
--   4. Exposes public.client_tasks view (owner-privileged, omitting ALL SB-internal columns)
--      for external client reads.
--   5. Exposes 3 narrow SECURITY DEFINER RPCs for external client writes, each returning
--      public.client_tasks (zero SB-internal columns):
--        - public.client_create_task(p_project_id uuid, p_payload jsonb)
--        - public.client_update_task(p_task_id uuid, p_payload jsonb)
--        - public.client_acknowledge_task(p_task_id uuid)
--   6. Hardens public.comments and public.activity_logs RLS via public.is_client_visible_task().
--
-- Run after migrations 060, 062, and 065. Safe and idempotent to re-run.

-- ---------------------------------------------------------------------------
-- 1. Helper: check whether the current user may view a task in client scope
-- ---------------------------------------------------------------------------
create or replace function public.is_client_visible_task(p_task_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    auth.uid() is not null
    and (
      public.is_internal_user()
      or exists (
        select 1
          from public.tasks t
         where t.id = p_task_id
           and coalesce(t.visibility_scope, 'internal_client') = 'internal_client'
           and public.can_access_project(t.project_id)
      )
    );
$$;

grant execute on function public.is_client_visible_task(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Restrict direct public.tasks RLS strictly to internal/admin users
--    (eliminates direct PostgREST column over-fetching of SB-internal columns)
-- ---------------------------------------------------------------------------
alter table public.tasks enable row level security;

drop policy if exists "Authenticated users can read tasks" on public.tasks;
drop policy if exists "Authenticated users can insert tasks" on public.tasks;
drop policy if exists "Authenticated users can update tasks" on public.tasks;
drop policy if exists "Authenticated users can delete tasks" on public.tasks;
drop policy if exists "Scoped users can read tasks" on public.tasks;
drop policy if exists "Scoped users can insert tasks" on public.tasks;
drop policy if exists "Scoped users can update tasks" on public.tasks;
drop policy if exists "Internal users can read tasks" on public.tasks;
drop policy if exists "Internal users can insert tasks" on public.tasks;
drop policy if exists "Internal users can update tasks" on public.tasks;
drop policy if exists "Internal users can delete tasks" on public.tasks;

create policy "Internal users can read tasks"
  on public.tasks for select
  to authenticated
  using (public.is_internal_user());

create policy "Internal users can insert tasks"
  on public.tasks for insert
  to authenticated
  with check (public.is_internal_user());

create policy "Internal users can update tasks"
  on public.tasks for update
  to authenticated
  using (public.is_internal_user())
  with check (public.is_internal_user());

create policy "Internal users can delete tasks"
  on public.tasks for delete
  to authenticated
  using (public.is_internal_user());

-- ---------------------------------------------------------------------------
-- 3. Defense-in-depth BEFORE INSERT OR UPDATE default-deny JSONB allowlist trigger
--    Any future column added to public.tasks is automatically protected by default.
-- ---------------------------------------------------------------------------
create or replace function public.guard_external_task_write()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_update_allowed text[] := array[
    'title',
    'description',
    'status',
    'responsible',
    'date_due',
    'intervention_date',
    'intervention_hours',
    'date_completed',
    'area_name',
    'area_code',
    'updated_by',
    'updated_at',
    'acknowledged_by',
    'acknowledged_at'
  ];
  v_insert_allowed text[] := array[
    'id',
    'task_number',
    'project_id',
    'title',
    'description',
    'status',
    'responsible',
    'date_due',
    'intervention_date',
    'intervention_hours',
    'date_completed',
    'area_name',
    'area_code',
    'visibility_scope',
    'created_by',
    'created_at',
    'updated_by',
    'updated_at'
  ];
begin
  if public.is_internal_user() or auth.uid() is null then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if (to_jsonb(new) - v_update_allowed) is distinct from (to_jsonb(old) - v_update_allowed) then
      raise exception 'External client accounts cannot modify protected task fields.'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if tg_op = 'INSERT' then
    if coalesce(new.visibility_scope, 'internal_client') <> 'internal_client' then
      raise exception 'External client accounts can only create internal_client tasks.'
        using errcode = '42501';
    end if;

    if exists (
      select 1
        from jsonb_each(to_jsonb(new) - v_insert_allowed) as kv(k, v)
       where v is not null
         and v <> 'null'::jsonb
         and v <> 'false'::jsonb
         and v <> '[]'::jsonb
         and v <> '""'::jsonb
    ) then
      raise exception 'External client accounts cannot populate protected task fields on insert.'
        using errcode = '42501';
    end if;
    return new;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_external_task_update on public.tasks;
drop trigger if exists trg_guard_external_task_write on public.tasks;
create trigger trg_guard_external_task_write
  before insert or update on public.tasks
  for each row
  execute function public.guard_external_task_write();

-- ---------------------------------------------------------------------------
-- 4. Client-safe read view (owner-privileged — omits ALL SB-internal columns)
-- ---------------------------------------------------------------------------
create or replace view public.client_tasks as
select
  t.id,
  t.task_number,
  t.project_id,
  t.title,
  t.description,
  t.status,
  t.assigned_to,
  t.responsible,
  t.created_by,
  t.created_at,
  t.updated_by,
  t.updated_at,
  t.date_due,
  t.intervention_date,
  t.intervention_hours,
  t.date_completed,
  t.area_name,
  t.area_code,
  t.visibility_scope,
  t.parent_task_id,
  t.is_milestone,
  t.is_critical,
  t.links,
  t.acknowledged_by,
  t.acknowledged_at,
  t.bucket_id,
  t.board_label_ids
from public.tasks t
where
  auth.uid() is not null
  and (
    public.is_internal_user()
    or (
      coalesce(t.visibility_scope, 'internal_client') = 'internal_client'
      and public.can_access_project(t.project_id)
    )
  );

revoke all on public.client_tasks from public, anon, authenticated;
grant select on public.client_tasks to authenticated;

comment on view public.client_tasks is
  'Client-safe projection of public.tasks omitting all Standard Bio internal columns and enforcing project/visibility isolation.';

-- ---------------------------------------------------------------------------
-- 5. Narrow SECURITY DEFINER RPCs for external client task writes
-- ---------------------------------------------------------------------------
create or replace function public.client_create_task(
  p_project_id uuid,
  p_payload jsonb
)
returns public.client_tasks
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_actor_email text;
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_key text;
  v_title text;
  v_inserted_id uuid;
  v_result public.client_tasks;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if p_project_id is null or not public.can_access_project(p_project_id) then
    raise exception 'Project not found or not accessible.' using errcode = '42501';
  end if;

  if jsonb_typeof(v_payload) <> 'object' then
    raise exception 'Payload must be a JSON object.' using errcode = '22023';
  end if;

  for v_key in select jsonb_object_keys(v_payload) loop
    if v_key not in (
      'title',
      'description',
      'status',
      'responsible',
      'date_due',
      'intervention_date',
      'intervention_hours',
      'date_completed',
      'area_name',
      'area_code'
    ) then
      raise exception 'External client accounts cannot modify field %.', v_key
        using errcode = '42501';
    end if;
  end loop;

  v_title := nullif(trim(coalesce(v_payload ->> 'title', '')), '');
  if v_title is null then
    raise exception 'Task title is required.' using errcode = '22023';
  end if;

  select lower(trim(email)) into v_actor_email
    from auth.users
   where id = v_uid;

  insert into public.tasks (
    project_id,
    title,
    description,
    status,
    responsible,
    date_due,
    intervention_date,
    intervention_hours,
    date_completed,
    area_name,
    area_code,
    visibility_scope,
    created_by,
    updated_by,
    updated_at
  )
  values (
    p_project_id,
    v_title,
    nullif(trim(coalesce(v_payload ->> 'description', '')), ''),
    coalesce(nullif(trim(coalesce(v_payload ->> 'status', '')), ''), 'Pending'),
    nullif(trim(coalesce(v_payload ->> 'responsible', '')), ''),
    nullif(trim(coalesce(v_payload ->> 'date_due', '')), '')::date,
    nullif(trim(coalesce(v_payload ->> 'intervention_date', '')), '')::date,
    case
      when v_payload ? 'intervention_hours' and jsonb_typeof(v_payload -> 'intervention_hours') = 'number'
      then (v_payload ->> 'intervention_hours')::numeric
      else null
    end,
    nullif(trim(coalesce(v_payload ->> 'date_completed', '')), '')::date,
    nullif(trim(coalesce(v_payload ->> 'area_name', '')), ''),
    nullif(trim(coalesce(v_payload ->> 'area_code', '')), ''),
    'internal_client',
    v_uid,
    v_actor_email,
    now()
  )
  returning id into v_inserted_id;

  select * into v_result
    from public.client_tasks
   where id = v_inserted_id;

  return v_result;
end;
$$;

revoke all on function public.client_create_task(uuid, jsonb) from public;
grant execute on function public.client_create_task(uuid, jsonb) to authenticated;

create or replace function public.client_update_task(
  p_task_id uuid,
  p_payload jsonb
)
returns public.client_tasks
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_actor_email text;
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_key text;
  v_result public.client_tasks;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if p_task_id is null or not public.is_client_visible_task(p_task_id) then
    raise exception 'Task not found or not accessible.' using errcode = '42501';
  end if;

  if jsonb_typeof(v_payload) <> 'object' then
    raise exception 'Payload must be a JSON object.' using errcode = '22023';
  end if;

  for v_key in select jsonb_object_keys(v_payload) loop
    if v_key not in (
      'title',
      'description',
      'status',
      'responsible',
      'date_due',
      'intervention_date',
      'intervention_hours',
      'date_completed',
      'area_name',
      'area_code'
    ) then
      raise exception 'External client accounts cannot modify field %.', v_key
        using errcode = '42501';
    end if;
  end loop;

  select lower(trim(email)) into v_actor_email
    from auth.users
   where id = v_uid;

  update public.tasks
     set title = case when v_payload ? 'title' then coalesce(nullif(trim(coalesce(v_payload ->> 'title', '')), ''), title) else title end,
         description = case when v_payload ? 'description' then nullif(trim(coalesce(v_payload ->> 'description', '')), '') else description end,
         status = case when v_payload ? 'status' then nullif(trim(coalesce(v_payload ->> 'status', '')), '') else status end,
         responsible = case when v_payload ? 'responsible' then nullif(trim(coalesce(v_payload ->> 'responsible', '')), '') else responsible end,
         date_due = case when v_payload ? 'date_due' then nullif(trim(coalesce(v_payload ->> 'date_due', '')), '')::date else date_due end,
         intervention_date = case when v_payload ? 'intervention_date' then nullif(trim(coalesce(v_payload ->> 'intervention_date', '')), '')::date else intervention_date end,
         intervention_hours = case
           when v_payload ? 'intervention_hours' and jsonb_typeof(v_payload -> 'intervention_hours') = 'number'
           then (v_payload ->> 'intervention_hours')::numeric
           when v_payload ? 'intervention_hours' and jsonb_typeof(v_payload -> 'intervention_hours') = 'null'
           then null
           else intervention_hours
         end,
         date_completed = case when v_payload ? 'date_completed' then nullif(trim(coalesce(v_payload ->> 'date_completed', '')), '')::date else date_completed end,
         area_name = case when v_payload ? 'area_name' then nullif(trim(coalesce(v_payload ->> 'area_name', '')), '') else area_name end,
         area_code = case when v_payload ? 'area_code' then nullif(trim(coalesce(v_payload ->> 'area_code', '')), '') else area_code end,
         updated_by = v_actor_email,
         updated_at = now()
   where id = p_task_id;

  select * into v_result
    from public.client_tasks
   where id = p_task_id;

  return v_result;
end;
$$;

revoke all on function public.client_update_task(uuid, jsonb) from public;
grant execute on function public.client_update_task(uuid, jsonb) to authenticated;

create or replace function public.client_acknowledge_task(
  p_task_id uuid
)
returns public.client_tasks
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_actor_email text;
  v_result public.client_tasks;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if p_task_id is null or not public.is_client_visible_task(p_task_id) then
    raise exception 'Task not found or not accessible.' using errcode = '42501';
  end if;

  select lower(trim(email)) into v_actor_email
    from auth.users
   where id = v_uid;

  update public.tasks
     set acknowledged_by = v_uid,
         acknowledged_at = now(),
         updated_by = v_actor_email,
         updated_at = now()
   where id = p_task_id;

  select * into v_result
    from public.client_tasks
   where id = p_task_id;

  return v_result;
end;
$$;

revoke all on function public.client_acknowledge_task(uuid) from public;
grant execute on function public.client_acknowledge_task(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Update cross-table RLS policies to use SECURITY DEFINER is_client_visible_task()
--    (compatible with internal-only public.tasks RLS + closes comments/activity_logs leaks)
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
           where c.user_id = profiles.id
             and c.type = 'client'
             and public.is_client_visible_task(c.task_id)
        )
      );

    drop policy if exists "Authenticated users can read client comments" on public.comments;
    create policy "Authenticated users can read client comments"
      on public.comments for select
      to authenticated
      using (
        type = 'client'
        and public.is_client_visible_task(task_id)
      );

    drop policy if exists "Authenticated users can insert client comments" on public.comments;
    create policy "Authenticated users can insert client comments"
      on public.comments for insert
      to authenticated
      with check (
        auth.uid() = user_id
        and type = 'client'
        and public.is_client_visible_task(task_id)
      );
  end if;

  if to_regclass('public.task_dependencies') is not null then
    drop policy if exists "Scoped users read task dependencies" on public.task_dependencies;
    create policy "Scoped users read task dependencies"
      on public.task_dependencies for select
      to authenticated
      using (
        public.is_internal_user()
        or (
          public.can_access_project(project_id)
          and public.is_client_visible_task(predecessor_task_id)
          and public.is_client_visible_task(successor_task_id)
        )
      );
  end if;

  if to_regclass('public.activity_logs') is not null then
    drop policy if exists "Shared project users can read activity logs" on public.activity_logs;
    create policy "Shared project users can read activity logs"
      on public.activity_logs for select
      to authenticated
      using (
        public.is_internal_user()
        or public.is_client_visible_task(task_id)
      );
  end if;
end $$;

notify pgrst, 'reload schema';
