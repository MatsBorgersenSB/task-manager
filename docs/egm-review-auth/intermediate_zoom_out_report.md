# Stage 8: Intermediate Zoom Out Review Report

**Target:** `C:\Users\aar20\Task_manager\docs\egm-review-auth\as_built_auth_isolation_spec.md` (Lines 1–220)  
**Baseline Report:** `C:\Users\aar20\Task_manager\docs\egm-review-auth\zoom_out_report.md`  
**Standard:** `zoom-out-standard.md`

## Reviewer Status

| Reviewer | Status | Agent Record |
| --- | --- | --- |
| `egm-zoom-out` (fresh instance) | completed | `c9c6331e-0b5d-4051-a16a-7dcf5d13bc68` |

---

## 1. Stage 5 Carryover Audit (Uninterrupted Run)

Because no edits were applied to `as_built_auth_isolation_spec.md` between Stage 5 and Stage 8, all 7 Stage 5 Zoom Out findings (`ZO-1`–`ZO-7`) remain **OPEN**, with additional code evidence verified:
- **ZO-1 (Blocker — OPEN):** Confirmed `rowToTask` (`db-mapper.ts:176`) maps `template_notes` without deleting it in `mode === "client"`, and `labels.ts` retains dead client definitions for `ACTION_COMMENT_FIELD`.
- **ZO-2 (Blocker — OPEN):** Confirmed manual schema drift masks missing security/audit migrations and leaves fail-open fallback branches (`can_access_project` missing-`project_users` branch, `readService.ts` `!row.is_shared` branch). *(Note: reviewer also cited `readService.ts:28-29` as duplicated `updated_at`; parent verification confirmed line 29 actually omits `updated_at`, verified by unit test `mcpReadOnly.test.ts`.)*
- **ZO-3 (Major — OPEN):** `readService.ts:61-69` still bypasses `mcp_enabled` for `'second_brain'` and `'api'` tokens.
- **ZO-4 (Major — OPEN):** Server-rendered `app/admin/layout.tsx` and `app/internal/layout.tsx` subtree guards remain unevaluated.
- **ZO-5 (Major — OPEN):** Dual SQL `UPDATE auth.users` + Auth Admin API ban paths remain; `admin/actions.ts:195-266` duplicates self-check and last-admin logic already in `064`.
- **ZO-6 (Major — OPEN):** Inverted import from `lib/admin/delete-auth-user` into `app/api/mcp/route.ts`, duplicated missing-RPC sniffers, 4 `@deprecated` wrappers in `profiles-server.ts`, and full-list project/task fetches in `readService.ts`.
- **ZO-7 (Nit — OPEN):** Raw symbol and column inventories remain inline in CUJs and high-level prose.

---

## 2. New High-Altitude Findings (Stage 8)

### ZO-8: Incomplete Isolation Scope — Adjacent PostgREST Tables, Cross-Table Leaks & Routes Omitted — Severity: 🔴 Blocker
- **Affected Scope:** Lines 18, 83–84, 95, 106–108, 120, 124–127, 162–182
- **Discrepancy Description:**
  1. `045_fix_profiles_rls_recursion.sql:39-54` (`"Read profiles for visible comments"`) allows any authenticated user to read `public.profiles` for anyone who authored any `comments.type = 'client'` row with no `can_access_project` check.
  2. `060_harden_tasks_and_dependencies_rls.sql:205-208` (`"Scoped users read task dependencies"`) checks only `can_access_project(project_id)` without checking `visibility_scope = 'internal_client'` on linked tasks.
  3. `can_access_project()` (`060:73-81`) checks `pr.is_shared = true` and `project_users.email` but never checks `pr.deleted_at IS NULL`, allowing direct PostgREST access to tasks in soft-deleted shared projects.
  4. `comments`, `activity_logs`, `project_activity`, `project_buckets`, `project_board_labels`, `/share/project/[id]`, and `/api/access/session` appear in the diagram/inventory with no documented isolation audit.
- **Recommendation:** Add a complete Trust Boundary Inventory covering every PostgREST table and route reachable by `external` users.

### ZO-9: Goal-Level Contradiction & Technically Impossible Open Question — Severity: 🔴 Blocker
- **Affected Scope:** Lines 21–27, 33, 37, 40, 170–172
- **Discrepancy Description:**
  1. Goals #1–#4 and #6 mandate fail-closed RLS, audited admin actions, and schema-lag fallbacks without dropping security checks, directly contradicting Non-Goal #4 (excluding deployment migration checks while prod runs without `003`/`004`/`060`/`062`).
  2. Open Question #1 proposes Postgres column-level `REVOKE`/`GRANT` on `public.tasks`, which does not work under Supabase's shared `authenticated` role (revoking a column from `authenticated` blocks internal users too).
- **Recommendation:** Remove column-level `REVOKE`/`GRANT` from Open Question #1 and separate additive UI migrations (temporary fallback allowed) from security/audit migrations (hard pre-deploy gate or fail-closed rejection).

### ZO-10: Duplicated, Fail-Open `/api/chat` Task Layer Wrapping Writes Inside a Read-Fallback Loop — Severity: 🟡 Major
- **Affected Scope:** Lines 18, 47, 94–95, 126, 165 (`api/chat/route.ts`, `compactColumns.ts`)
- **Discrepancy Description:** `completeTask` executes `.from("tasks").update(...)` inside `selectWithColumnFallback()`, re-running the `UPDATE` on column error and dropping `.eq("visibility_scope", "internal_client")` on `CLIENT_COMPACT_TASK_SELECT_BASE` (where `isClientVisibleTask(undefined)` returns `true`). When `projectId` is omitted, `UPDATE ... WHERE task_number = taskId` mutates tasks across all accessible projects. `listCompactTasks` also has a dead `void baseQuery;` cast and fails open on `BASE`.
- **Recommendation:** Require `projectId` (or task UUID) for mutations, remove `CLIENT_COMPACT_TASK_SELECT_BASE` (never omit `visibility_scope` in client queries), and route `/api/chat` through the canonical client task boundary.

### ZO-11: Fragmented Identity/Access Truth & Dead `project_users.role` Abstraction — Severity: 🟡 Major
- **Affected Scope:** Lines 21–22, 31, 60, 117–118, 128–129, 176–180
- **Discrepancy Description:** Access bans (`auth.users.banned_until` / `access_denied`) are ignored by `authenticateIntegrationToken()` (`auth.ts:131-153`) and RLS role helpers; `project_users.role` (`internal | client`) is cited in the spec but never inspected by `037` or `060`; `NEXT_PUBLIC_COMPANY_EMAIL_DOMAIN ?? "yourcompany.com"` is copy-pasted across `profiles-server.ts`, `roles.ts`, and `labels.ts`.
- **Recommendation:** Centralize `COMPANY_DOMAIN` in `roles.ts`, document `project_users.role` accurately as informational metadata, and check ban status in `authenticateIntegrationToken()`.

### ZO-12: Over-Engineering Hazards in Stage 5 Remediation Proposals (YAGNI Guardrails) — Severity: 🟡 Major
- **Affected Scope:** Stage 5 `IC-1`, `IC-2`, `IC-3`, `IC-4`, `IC-6`
- **Discrepancy Description:** Warns against five over-engineered fixes if adopted wholesale: (1) splitting `public.tasks` into `task_internal_details` (forces dual-table writes/template rewrites across all internal screens), (2) syncing `profiles.role` into `auth.users.raw_app_meta_data` (creates a second source of truth and GoTrue coupling when two 10-line `layout.tsx` server guards suffice), (3) building a bespoke `get_schema_contract()` + `/api/health/schema` + UI banner framework instead of a pre-deploy migration check, (4) custom `mcp_reader` role + 4 PL/pgSQL RPCs for Phase-1 read-only MCP before Phase 2 exists, and (5) materializing `wbs_number` before timeouts are measured (fetching `(id, parent_task_id, task_number)` instead of `SELECT *` fixes payload bloat simply).
- **Recommendation:** Follow the minimal 4-step structural sequence: (1) close prod migration gaps & fail-open fallbacks, (2) isolate external clients via 2–3 narrow `SECURITY DEFINER` RPCs (keeping `public.tasks` RLS internal-only if `/client` does not need Realtime, or view + `BEFORE INSERT OR UPDATE` allowlist trigger if it does) while closing `045`/`060` adjacent table leaks, (3) add `admin/layout.tsx` & `internal/layout.tsx` and consolidate duplicate admin/helper paths, and (4) tighten spec scope and altitude.
