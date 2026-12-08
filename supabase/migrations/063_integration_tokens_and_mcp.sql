-- 063_integration_tokens_and_mcp.sql
-- Phase 1 foundation for external integrations (Claude MCP + Second Brain):
--   1. Per-project opt-in flag `projects.mcp_enabled` (defaults to false so client-shared
--      projects are never exposed to external AI services until explicitly approved).
--   2. Scoped, hashed `public.integration_tokens` table tied to internal user profiles.

alter table public.projects
  add column if not exists mcp_enabled boolean not null default false;

comment on column public.projects.mcp_enabled is
  'Explicit opt-in allowing external AI / MCP connectors (e.g. Claude) to access this project. Defaults to false for client-data governance.';

create table if not exists public.integration_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  client_type text not null default 'claude_mcp'
    check (client_type in ('claude_mcp', 'second_brain', 'api')),
  token_prefix text not null,
  token_hash text not null unique,
  scopes text[] not null default array['read']::text[]
    check (
      cardinality(scopes) > 0
      and scopes <@ array['read', 'write']::text[]
    ),
  allowed_project_ids uuid[],
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_integration_tokens_user_id
  on public.integration_tokens (user_id);

create index if not exists idx_integration_tokens_active_hash
  on public.integration_tokens (token_hash)
  where revoked_at is null;

alter table public.integration_tokens enable row level security;

drop policy if exists "integration_tokens_admin_select" on public.integration_tokens;
create policy "integration_tokens_admin_select"
  on public.integration_tokens
  for select
  to authenticated
  using (public.is_admin());

drop policy if exists "integration_tokens_admin_insert" on public.integration_tokens;
create policy "integration_tokens_admin_insert"
  on public.integration_tokens
  for insert
  to authenticated
  with check (public.is_admin());

drop policy if exists "integration_tokens_admin_update" on public.integration_tokens;
create policy "integration_tokens_admin_update"
  on public.integration_tokens
  for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "integration_tokens_admin_delete" on public.integration_tokens;
create policy "integration_tokens_admin_delete"
  on public.integration_tokens
  for delete
  to authenticated
  using (public.is_admin());

-- Optional manual opt-in examples (run explicitly after review):
--   update public.projects set mcp_enabled = true where name = 'INT_SB_Workspace';
--   -- Only after client-data / NDA / commercial AI plan approval:
--   -- update public.projects set mcp_enabled = true where name = 'Carbon Emergente';
