# Stage 5: Initial Zoom Out Review Report

**Target:** `C:\Users\aar20\Task_manager\docs\egm-review-auth\as_built_auth_isolation_spec.md` (Lines 1–220)  
**Standards:** `zoom-out-standard.md` (`egm-zoom-out`); `Mode: REVIEW` (`egm-inventive-catalyst`)

## Reviewer Status

| Reviewer | Status | Agent Record |
| --- | --- | --- |
| `egm-zoom-out` | completed | `ab9824e8-0248-439f-83eb-a032a05dba33` |
| `egm-inventive-catalyst` | completed | `b9be068b-217f-4c9e-a9e2-ecef7bc155fe` |

---

## Part 1: Zoom Out Review (`egm-zoom-out`)

**Context Sufficiency Check:** Pass. The specification defines the system objective, user roles, trust boundaries, and evaluation purpose for the as-built architecture.

### ZO-1: Symptom-Patching Column Isolation Across Four Fragile Layers (and False-Binary Alternatives) — Severity: 🔴 Blocker
- **Reviewer Lens:** `egm-zoom-out`
- **Affected Scope:** Lines 23, 37–38, 47, 124–127, 136–140, 148–152, 163–168
- **Discrepancy Description:** Exposing a single mixed client/internal `public.tasks` table directly over PostgREST has forced four overlapping, incomplete app- and trigger-layer strip lists:
  1. `CLIENT_TASK_SELECT_COLUMN_SETS` + `CLIENT_HIDDEN_FROM_VIEW` in `frontend/src/lib/tasks/db-mapper.ts` (lines 99–125, 196–201).
  2. Duplicated `CLIENT_COMPACT_TASK_SELECT_COLUMN_SETS` + `filterClientVisibleCompactRows` in `frontend/src/lib/chatbot/compactColumns.ts` and `frontend/src/app/api/chat/route.ts`.
  3. `payloadToRow(payload, "client")` in `frontend/src/lib/tasks/db-mapper.ts` (lines 206–258), which contradicts spec lines 47, 125, and 168 because `mode === "client"` is not checked for `intervention_hours`, `parent_task_id`, `project_id`, `bucket_id`, and `board_label_ids` (lines 230–250).
  4. Partial `BEFORE UPDATE` trigger `guard_external_task_update()` (`060`/`062`) checking 9 hardcoded columns while missing 8+ columns and omitting `BEFORE INSERT` entirely.
  Additionally, Alternative C bundles separate-table split and restricted SQL view together using cons that do not apply to a view/RPC, and Alternative A bundles routing only `/client` through Next.js Server Actions with rewriting the entire internal backend.
- **Rationale & Recommendation:** Split Alternative C into distinct structural fixes (revoking direct `public.tasks` privileges for external callers via restricted view/RPC vs. extracting `task_internal_details`) and evaluate routing only the narrow `/client` surface through existing Next.js Server Actions separately from a full backend rewrite.

### ZO-2: Treating Manual Migration Drift as a Non-Goal While Maintaining Sprawling Runtime Fallback Scaffolding — Severity: 🔴 Blocker
- **Reviewer Lens:** `egm-zoom-out`
- **Affected Scope:** Lines 16, 26, 33, 40, 130–131, 170–172, 186–187
- **Discrepancy Description:** Accepting permanent manual migration lag as a Non-Goal has produced pervasive fallback complexity (7 parallel `limit(0)` probes per session, multi-tier fallback arrays, duplicated error-sniffing helpers, dual RPC/service-role paths) that actively masks missing security migrations (`003`/`004` `audit_logs`/`write_audit_log`, `060` RLS, `062` update guard). Two documented fallbacks also target impossible schema states and fail open:
  1. `frontend/src/lib/integrations/readService.ts` (lines 61–67) falls back to `return !row.is_shared` when `projects.mcp_enabled` is absent, even though `063` creates `mcp_enabled` and `integration_tokens` together — failing open to all internal projects if `mcp_enabled` were absent.
  2. `can_access_project()` in `060_harden_tasks_and_dependencies_rls.sql` (lines 84–89) falls back to allowing any authenticated external user into any `is_shared = true` project when `public.project_users` does not exist.
- **Rationale & Recommendation:** Revisit Non-Goal #4 (add a CI/pre-deploy migration check or automated migration gate), remove impossible/fail-open fallbacks, and restrict runtime fallbacks to short-lived additive UI features—never security or audit primitives.

### ZO-3: Speculative YAGNI Polymorphism in `/api/mcp` Creates an Undocumented Opt-In Bypass — Severity: 🟡 Major
- **Reviewer Lens:** `egm-zoom-out`
- **Affected Scope:** Lines 25, 32, 65–68, 128–129, 176–177
- **Discrepancy Description:** `063_integration_tokens_and_mcp.sql` and `frontend/src/lib/integrations/auth.ts` add speculative `client_type` values (`'claude_mcp' | 'second_brain' | 'api'`) and `'write'` scope before Phase 2 exists. In `frontend/src/lib/integrations/readService.ts` (lines 61–69), `isProjectEligibleForPrincipal()` only checks `row.mcp_enabled === true` when `principal.clientType === "claude_mcp"`, returning `true` unconditionally for `'second_brain'` and `'api'` tokens (exposing client-shared projects regardless of `mcp_enabled`). The spec omits this bypass.
- **Rationale & Recommendation:** Enforce `row.mcp_enabled === true` unconditionally for all integration principals in Phase 1 and defer speculative client types and unused `'write'` scopes until a concrete consumer exists.

### ZO-4: False Binary on Route Gating: Missing Next.js App Router `layout.tsx` Subtree Guards — Severity: 🟡 Major
- **Reviewer Lens:** `egm-zoom-out`
- **Affected Scope:** Lines 119–122, 142–146, 173–175
- **Discrepancy Description:** Alternative B evaluates only Edge Middleware (`middleware.ts`), overlooking server-rendered `app/admin/layout.tsx` and `app/internal/layout.tsx` subtree guards. Also notes a minor mismatch in `frontend/src/lib/profiles-server.ts` (lines 129–148): JSDoc says external users redirect to `/dashboard`, while code redirects them to `/client`.
- **Rationale & Recommendation:** Centralize `/admin/*` and `/internal/*` route gating in server-rendered `layout.tsx` files without Edge middleware DB lookups.

### ZO-5: Dual User-Access-Ban Implementation & Anti-Pattern of Direct SQL Mutation of `auth.users` — Severity: 🟡 Major
- **Reviewer Lens:** `egm-zoom-out`
- **Affected Scope:** Lines 60, 122–123, Additional Resources (`user-access.ts`, `064_audit_user_access.sql`)
- **Discrepancy Description:** `frontend/src/lib/admin/user-access.ts` maintains two full ban implementations: SQL RPCs (`059`/`064`) directly executing `UPDATE auth.users` (coupled to GoTrue internals) and an Auth Admin API fallback.
- **Rationale & Recommendation:** Consolidate onto the Supabase Auth Admin API + `recordAdminAuditLog` inside `admin/actions.ts` (consistent with email updates and user deletion).

### ZO-6: Redundant Endpoints, Misplaced Service-Role Factory, Duplicated Helpers, and Full-Table MCP Scans — Severity: 🟡 Major
- **Reviewer Lens:** `egm-zoom-out`
- **Affected Scope:** Lines 18, 96–98, 122–129, 181–182, 188
- **Discrepancy Description:** `POST /api/admin/delete-user` duplicates `deleteUserAction` with a fourth bespoke auth scheme; `createServiceRoleClient()` is defined inside `frontend/src/lib/admin/delete-auth-user.ts` (creating an inverted dependency from `/api/mcp`); missing-RPC detection is duplicated across `audit.ts` and `user-access.ts`; `profiles-server.ts` retains 4 `@deprecated` wrappers; `assertAccessibleProject()` fetches all projects to validate one `projectId`; `getTaskDetails`/`listProjectChanges` hydrate full project task rows for WBS numbering.
- **Rationale & Recommendation:** Retire `POST /api/admin/delete-user`, move `createServiceRoleClient()` to `frontend/src/lib/supabase/serviceRole.ts`, centralize missing-RPC detection in `schemaFallback.ts`, clean up deprecated wrappers, and query single projects by ID in `assertAccessibleProject()`.

### ZO-7: Altitude Drops (Implementation Weeds) in CUJs and High-Level Sections — Severity: 🟢 Nit
- **Reviewer Lens:** `egm-zoom-out`
- **Affected Scope:** Lines 38, 43–68, 115–131, 167
- **Discrepancy Description:** CUJs and high-level sections embed raw internal constants, helper names, and 17+ SQL column names inline instead of focusing on actors, trust boundaries, and invariants.
- **Rationale & Recommendation:** Move concrete symbol/column inventories to an appendix or code reference.

---

## Part 2: Inventive Catalyst Review (`egm-inventive-catalyst`, `Mode: REVIEW`)

### IC-1: Single-Table Simplicity vs. Database-Enforced Column Confidentiality & Fail-Closed Client Writes — Severity: 🟡 Major
- **Reviewer Lens:** `egm-inventive-catalyst`
- **Affected Scope:** Lines 37–38, 124–127, 135–139, 147–151, 163–168
- **False Compromise:** Treating single-table `public.tasks` ergonomics and database-enforced column confidentiality/write isolation as mutually exclusive. Also notes Open Question #1's mention of Postgres column-level `REVOKE`/`GRANT` on `public.tasks` does not work under Supabase's shared `authenticated` role (revoking a column from `authenticated` blocks internal users too), and a denylist trigger makes every future column fail-open by default.
- **Proposed Resolution:**
  - *Read Isolation (Extraction/Intermediary or Vertical Segmentation):* Either revoke direct `SELECT` on `public.tasks` from `authenticated` and expose a scoped SQL view/RPC masking SB columns via `CASE WHEN public.is_internal_user() THEN ... ELSE NULL END`, or split SB-only fields into a 1:1 `public.task_internal_details` table with `is_internal_user()` RLS.
  - *Write Isolation (Inversion — Denylist → Default-Deny Allowlist Trigger):* Invert `guard_external_task_update` into a `BEFORE INSERT OR UPDATE` allowlist trigger comparing `(to_jsonb(NEW) - v_client_writable_cols) IS DISTINCT FROM (to_jsonb(OLD) - v_client_writable_cols)`.
- **Secondary Liabilities:** Revoking base-table `SELECT` breaks Supabase Realtime subscriptions on `public.tasks`; vertical split requires dual-table write coordination/backfill; allowlist triggers must explicitly allow system-maintained columns (`updated_at`, `updated_by`, `task_number`).

### IC-2: Graceful Schema-Lag Fallback vs. Fail-Closed Security & Audit Invariants — Severity: 🟡 Major
- **Reviewer Lens:** `egm-inventive-catalyst`
- **Affected Scope:** Lines 26, 40, 123, 130–131, 169–171, 186
- **False Compromise:** Treating optional UI features and security/audit primitives with the same passive fallback pattern—causing silent fail-open degradation in `/api/chat` (`CLIENT_COMPACT_TASK_SELECT_BASE` omits `visibility_scope`, and `isClientVisibleTask(undefined)` defaults to `"internal_client"`), `can_access_project()` (missing `project_users` fallback), and `recordAdminAuditLog` / `064` (silent audit skipping).
- **Proposed Resolution (Segmentation + Self-Service):** Partition schema checks into an Optional Feature Tier vs. a fail-closed Security Floor Contract checked in one round-trip via a read-only `get_schema_contract()` RPC, paired with `/api/health/schema` and an `/admin` banner blocking destructive admin operations when `write_audit_log` is absent.
- **Secondary Liabilities:** Trades availability for confidentiality during out-of-order deploys; requires updating the contract RPC on security-critical migrations.

### IC-3: Zero-OAuth Phase-1 MCP Velocity vs. Raw `SUPABASE_SERVICE_ROLE_KEY` RLS Bypass — Severity: 🟡 Major
- **Reviewer Lens:** `egm-inventive-catalyst`
- **Affected Scope:** Lines 25, 39, 97, 128–129, 153–157, 175–177
- **False Compromise:** Assuming that deferring OAuth 2.1 forces `/api/mcp` to execute raw `.from("tasks")` / `.from("projects")` queries with `SUPABASE_SERVICE_ROLE_KEY`. Also exposes a concrete security defect: `authenticateIntegrationToken()` checks `profiles.role` but never checks `auth.users.banned_until` / `app_metadata.access_denied`, leaving a banned employee's MCP token active until manually revoked.
- **Proposed Resolution (Extraction + Intermediary):** Keep personal `sbtm_...` bearer tokens while moving MCP queries behind dedicated Postgres RPCs (`mcp_list_projects`, `mcp_list_tasks`, `mcp_get_task`, `mcp_list_changes`) or a least-privilege read-only Postgres role (`mcp_reader` + `SET LOCAL TRANSACTION READ ONLY`) that enforces `mcp_enabled`, active status, `allowed_project_ids`, and non-banned status inside Postgres.
- **Secondary Liabilities:** Moves MCP query shapes into SQL migrations, increasing deployment coupling.

### IC-4: Edge Latency & Redirect-Loop Avoidance vs. Centralized Fail-Closed Route Gating — Severity: 🟡 Major
- **Reviewer Lens:** `egm-inventive-catalyst`
- **Affected Scope:** Lines 80–98, 119–121, 141–145, 172–174
- **False Compromise:** Treating Edge redirect loops/DB lookups and centralized route gating as binary opposites, leaving new `/admin/*` or `/internal/*` pages fail-open at the route layer.
- **Proposed Resolution (Preliminary Action + Segmentation):** Sync `profiles.role` into server-only `auth.users.raw_app_meta_data` (or Custom Access Token Hook) so `middleware.ts` reads `user.app_metadata.role` from the already-executed `getUser()` call with zero extra DB queries and enforces one-way redirects, paired with `app/admin/layout.tsx` and `app/internal/layout.tsx` server layouts as defense-in-depth.
- **Secondary Liabilities:** Requires keeping `profiles.role` and `raw_app_meta_data` synchronized (plus backfill); App Router layouts do not re-run on soft sibling navigations, so `assertAdmin()` and RLS remain authoritative.

### IC-5: Pre-Signup Email Invite Convenience vs. Immutable UUID Project Membership — Severity: 🟢 Nit
- **Reviewer Lens:** `egm-inventive-catalyst`
- **Affected Scope:** Lines 22, 178–180
- **False Compromise:** Coupling pre-signup email invites and active memberships in one email-keyed `project_users` table, forcing `lower(trim(email))` RLS joins and fragile email-change fan-out.
- **Proposed Resolution (Segmentation + Preliminary Action):** Add nullable `user_id uuid references public.profiles(id)` to `project_users`, auto-claim matching rows in `ensure_user_profile()`, and authorize active users by indexed `user_id = auth.uid()`.
- **Secondary Liabilities:** Requires additive migration/backfill and handling two states (`user_id IS NULL` pending vs. bound).

### IC-6: Exact WBS `display_number` Accuracy vs. Bounded Serverless MCP Read Scaling — Severity: 🟢 Nit
- **Reviewer Lens:** `egm-inventive-catalyst`
- **Affected Scope:** Line 188
- **False Compromise:** Fetching `SELECT *` for entire projects in `getTaskDetails` and `listProjectChanges` solely to recompute WBS `display_number` in Node memory.
- **Proposed Resolution (Preliminary Action):** Compute WBS numbers via a minimal-column recursive CTE (`id, parent_task_id, task_number`) or materialize `wbs_number` on `public.tasks` during numbering/re-parenting RPCs (`055`, `061`).
- **Secondary Liabilities:** Materialized column requires transactional descendant updates on re-parenting/renumbering.
