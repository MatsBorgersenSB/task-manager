# Supabase Migration Dependency Matrix

Operational reference for Standard Bio Task Manager schema synchronization (`supabase/migrations/001`–`064`).

## Production status (latest live audit: 2026-11-27, `albelxghvdxwooskyzfe`)

Verified via PostgREST OpenAPI schema + read-only probes (supersedes the earlier pre-051 audit):

- **Present in prod:** `projects` (incl. lifecycle + template cols), `project_lifecycle_events`, `project_users`, `tasks` (incl. `parent_task_id`, `is_milestone`, `is_critical`, `template_notes`, `source_template_task_id`, `acknowledged_by`, `acknowledged_at`, `links`, `visibility_scope`), `task_dependencies`, `project_templates` (incl. `slug`), `project_template_tasks`, `project_template_task_dependencies`, `comments`, `activity_logs`, `project_activity`, `user_notifications`, `conversations`, `conversation_participants`, `messages`, `areas`, `profiles` (base cols), and RPCs `is_admin`, `is_internal_user`, `ensure_user_profile`, `transition_project_lifecycle`, `permanently_delete_project`, `get_project_delete_impact`, `admin_get_lifecycle_dashboard`, `instantiate_project_from_template`, `renumber_project_tasks`, `set_task_display_number`, `admin_list_denied_user_ids`, `admin_set_user_access`.
- **Missing in prod as of 2026-11-27 (causes Postgres `42703` & PostgREST `PGRST202`/`PGRST205` errors):**
  - `003` / `004` / `053`: `invites`, `audit_logs`, `write_audit_log`, `admin_update_user_role`, `admin_create_invite`, `admin_update_user_email`
  - `017` / `020`: `conversation_participants.last_read_at`, `ensure_chat_participants`
  - `050`: `profiles.(display_name, last_login_at, last_activity_at)`, `user_login_sessions`, Access Center RPCs (`record_user_login`, `record_user_activity`, `end_user_login_session`, `admin_get_access_directory`, `admin_get_user_access_detail`, `admin_get_recent_suspicious_logins`)
  - `052`: `user_notifications.(actor_user_id, event_type)`, `project_activity.(updated_by, updated_at)`, `comments.(updated_by, updated_at)`
  - `057`: `project_buckets`, `project_board_labels`, `tasks.(bucket_id, board_label_ids)`
  - `060` / `062`: `can_access_project`, hardened `tasks`/`task_dependencies`/template RLS, `tasks.execution_rank`, `guard_external_task_update` trigger
- **Newer migrations added after 2026-11-27 (apply in Supabase SQL Editor after local verification):**
  - `063`: `projects.mcp_enabled`, `public.integration_tokens`
  - `064`: `admin_set_user_access` `write_audit_log` recording
- **Consolidated idempotent repair script (covers gaps through `062`):** `supabase/fixes/apply_missing_prod_migrations.sql` (run once in Supabase SQL Editor, then apply `063` and `064`).

## Dependency matrix (036–064)

| Migration | Purpose | Requires | Required by | Safe alone? |
|-----------|---------|----------|-------------|-------------|
| **036** | `tasks.parent_task_id` | 006 tasks | 046, 048 RPC, 051 RPC, 058, 061 | Yes (additive) |
| **037** | `project_users`, sharing RLS | 006 projects, profiles | 038, 039, 050, 051, 060 | Yes |
| **038** | Backfill `is_shared` | 037 | — | Yes (data only) |
| **039** | `is_shared` sync trigger | 037 | — | Yes |
| **040** | Rename default project | projects | — | Yes |
| **041** | `projects.links` | projects | — | Yes |
| **042** | `activity_logs.event_type` | activity_logs | — | Yes |
| **043** | Acknowledgements, `project_activity` | tasks, activity_logs | 051 impact RPC, 052 | Yes |
| **044** | Per-project `task_number` + trigger | tasks | 055, 061 | Yes (renumbers data) |
| **045** | `is_internal_user()`, profiles RLS fix | 003 `is_admin`, profiles | 046, 050, 051, 057, 060, 062 | Yes |
| **046** | `validate_task_parent_hierarchy()` (depth-2) | **036** | 058 | No |
| **047** | Template tables (foundation) | areas | 048, 049 | Yes |
| **048** | Template versioning, deps, instantiate RPC | **047** | 049, 051 RPC | No |
| **049** | Seed Standard Bio templates | **048** (`slug` column) | — | No |
| **050** | Access Center sessions + RPCs | **045**, profiles, **037** | — | No |
| **051** | Project lifecycle columns + RPCs + RLS | **045**, **037**, **036**, **048** cols | 056 | No (DDL block lines 87–95 safe alone) |
| **052** | Attribution cols on `project_activity`, `user_notifications`, `comments` | **043**, comments, user_notifications | — | Yes (additive) |
| **053** | `admin_update_user_email()` RPC | 003/004 `is_admin`, `write_audit_log`, **037** | — | No |
| **054** | `notify pgrst, 'reload schema'` | — | — | Yes |
| **055** | Per-project `renumber_project_tasks` + `set_task_display_number` + `assign_task_number` | tasks (idempotent over 044) | 061 | Yes |
| **056** | `permanently_delete_project` from active/completed (auto-archives) | **051** | — | No |
| **057** | `project_buckets`, `project_board_labels`, `tasks.(bucket_id, board_label_ids)` | projects, tasks | — | Yes (idempotent; includes role helpers) |
| **058** | Nested task hierarchy (`validate_task_parent_hierarchy()` replaces depth-2 limit) | **036**, **046** | — | No |
| **059** | `admin_set_user_access()` + `admin_list_denied_user_ids()` | 003 `is_admin`, profiles, auth.users | 064 | Yes |
| **060** | `can_access_project()`, hardened RLS on tasks/dependencies/templates, external update guard | projects, tasks, **037** (optional-checked) | — | Yes (idempotent) |
| **061** | WBS main task numbering (1..M) vs subtask internal numbering (100001+) | **036**, **055** | — | No |
| **062** | `tasks.execution_rank` + `guard_external_task_update()` & trigger | tasks, `is_internal_user()` | — | Yes (additive; recreates trigger itself; run **060** for hardened RLS) |
| **063** | `projects.mcp_enabled` (default `false`) + `public.integration_tokens` (admin-only RLS) | projects, profiles, `is_admin()` | — | Yes (additive; client-shared projects stay disabled until opted in) |
| **064** | Adds `write_audit_log` recording to `admin_set_user_access()` | **059** (checks `write_audit_log` existence) | — | Yes (idempotent) |

## Dependency chains

```
036 → 046 → 058 (nested subtasks; replaces the depth-2 trigger)
036 + 044 → 055 → 061 (per-project & WBS main/subtask numbering)
037 → 038 → 039
037 → 050
037 → 051 → 056 (project lifecycle & delete from active/completed)
043 → 052 (activity/comment/notification attribution)
045 → 046, 050, 051, 060, 062
047 → 048 → 049 → 054 (schema cache reload)
059 → 064 (user access control + audit logging)
```

## Recommended execution order (fresh or catch-up DB)

Apply in Supabase SQL Editor **in this order**:

1. `001`–`034` (base auth, profiles, invites, audit logs, tasks, chat, areas, links, interventions)
2. `036_parent_task_id.sql`
3. `037_project_sharing.sql`
4. `038_restore_project_sharing.sql`
5. `039_project_users_shared_trigger.sql`
6. `040_rename_default_project.sql`
7. `041_project_links.sql`, `042_task_activity_events.sql`, `043_client_collaboration.sql` *(skip if already applied)*
8. `044_per_project_task_numbers.sql`
9. `045_fix_profiles_rls_recursion.sql`
10. `046_task_hierarchy_protection.sql`
11. `047_project_templates_foundation.sql`
12. `048_project_execution_platform.sql`
13. `049_seed_standard_bio_templates.sql`
14. `050_user_access_intelligence.sql`
15. `051_project_lifecycle.sql`
16. `052_activity_attribution.sql`
17. `053_admin_update_user_email.sql`
18. `054_reload_postgrest_schema.sql`
19. `055_renumber_project_tasks.sql`
20. `056_allow_delete_active_projects.sql`
21. `057_board_buckets_and_labels.sql`
22. `058_nested_task_hierarchy.sql`
23. `059_admin_user_access.sql`
24. `060_harden_tasks_and_dependencies_rls.sql`
25. `061_wbs_main_task_numbering.sql`
26. `062_task_execution_rank.sql`
27. `063_integration_tokens_and_mcp.sql`
28. `064_audit_user_access.sql`
29. `065_harden_auth_and_rls_boundaries.sql`
30. `066_database_enforced_client_tasks_boundary.sql`

## Board buckets & labels (057)

Additive, safe alone after `tasks` and `projects` exist:

- `project_buckets`, `project_board_labels`
- `tasks.bucket_id`, `tasks.board_label_ids`

If Board “Buckets” grouping or labels fail, apply `057_board_buckets_and_labels.sql` in the Supabase SQL Editor.

## Emergency fix (projects invisible)

If the app errors on `projects.deleted_at does not exist`, run **only** the `ALTER TABLE public.projects` lifecycle block from `supabase/migrations/051_project_lifecycle.sql` (**lines 87–95**). This is additive and does not delete data.

## Verification queries

```sql
SELECT column_name FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'projects'
ORDER BY column_name;

SELECT proname FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND proname IN (
    'is_internal_user',
    'instantiate_project_from_template',
    'transition_project_lifecycle',
    'write_audit_log',
    'can_access_project'
  );
```

## Runtime schema capability probes (`frontend/src/lib/supabase/schemaCapabilities.ts`)

The frontend detects schema capabilities at runtime and falls back cleanly when optional migrations are not yet applied:

| Capability flag | Probe(s) | Migration hint | User impact if missing |
|-----------------|----------|----------------|------------------------|
| `projectLifecycle` | `projects.deleted_at` **and** `project_lifecycle_events` table | `051_project_lifecycle.sql` | Resilient `fetchProjects` fallback; lifecycle UI hidden |
| `projectUsers` | `project_users` table | `037_project_sharing.sql` | Client invite fails with migration hint |
| `taskHierarchy` | `tasks.parent_task_id` | `036`, `046`, `058` | Subtask/move-under features error |
| `templatePlatform` | `project_templates.slug` | `048`, `049` | Template wizard / instantiate disabled |
| `accessCenter` | `user_login_sessions` table | `050_user_access_intelligence.sql` | Session tracking skipped (no 500) |
| `boardBuckets` | `project_buckets` table | `057_board_buckets_and_labels.sql` | Custom Planner board buckets & labels unavailable |

## Data integrity & feature notes

- **Task numbers:** `createTask` (`frontend/src/lib/tasks/api.ts`) omits `task_number` on insert and directs duplicate-key errors to `055_renumber_project_tasks.sql`. Apply `055` and `061_wbs_main_task_numbering.sql` for per-project sequential main-task numbering (`1..M`) with separate subtask numbers (`100001+`).
- **Execution rank (`062`):** Until `062` is applied, internal sequence reordering (`saveExecutionRanks`) reports that order could not be saved. Client task selects (`CLIENT_TASK_SELECT_COLUMN_SETS`) never request `execution_rank`. Migration `062` defines both `guard_external_task_update()` and `trg_guard_external_task_update`; apply `060` as well for hardened RLS policies.
- **MCP opt-in (`063`):** Until `063` is applied, `/api/mcp` rejects requests cleanly (no tokens exist) and `readService.ts` fails closed across all token types if `mcp_enabled` is absent.
- **User access audit (`064`):** Adds `write_audit_log` recording inside `admin_set_user_access` whenever `write_audit_log` exists.
- **Auth & RLS hardening (`065`):** Removes caller-supplied `company_domain` trust from `ensure_user_profile` via server-only `public.app_auth_settings`, fixes cross-tenant `profiles`/`task_dependencies`/`can_access_project` RLS leaks, and revokes active `integration_tokens` inside `admin_set_user_access` on user ban.
- **Database-enforced client task boundary (`066`):** Locks direct `public.tasks` RLS to `is_internal_user()`, adds `BEFORE INSERT OR UPDATE` default-deny JSONB allowlist trigger (`trg_guard_external_task_write`), exposes client-safe `public.client_tasks` view + `client_create_task` / `client_update_task` / `client_acknowledge_task` `SECURITY DEFINER` RPCs, and hardens `comments`/`activity_logs`/`profiles`/`task_dependencies` RLS via `public.is_client_visible_task()`. Until `066` is applied in Supabase, client-mode UI and `/api/chat` fall back cleanly to the app-hardened `public.tasks` path.
