# Task Manager — As-Built Architecture Specification: Auth, Roles & Client/Internal Isolation

*   **Author:** Engineering / Architecture Evaluation
*   **Status:** Reviewed & Reconciled (As-Built Baseline — EGM Stages 5–8 Resolved)
*   **Date:** 2026-12-09

--------------------------------------------------------------------------------

## Overview

Standard Bio (SB) Task Manager serves two user groups from one Next.js 15 + Supabase application: **Standard Bio internal staff** (`admin`, `internal`) using the internal Task Manager workspace, and **external clients** (`external`) using the Project Portal. This document specifies the **as-built** authentication, authorization, client/internal data isolation, and external-integration boundary architecture in the repository—including verified security defects discovered during review and their required remediation targets.

## The Problem

Commissioning and plant projects require close collaboration with external clients on shared tasks while keeping Standard Bio internal notes, risk assessments, internal statuses, execution sequencing, and internal-only tasks hidden from clients. The application operates without a separate custom backend service: browser clients talk directly to Supabase PostgREST using the anon key and user JWTs, while Vercel deploys Next.js code independently from manual SQL migration execution in Supabase.

The architecture must prevent cross-role and cross-project data exposure across four entry surfaces—Next.js App Router pages, browser-to-Supabase PostgREST queries, Next.js API routes (`/api/chat`, `/api/access/session`, `/api/admin/delete-user`), and bearer-token external integrations (`/api/mcp`)—without silently disabling security controls when production database migrations lag behind deployed frontend code.

## Goals

*   **Strict Role Separation:** Assign every user one role (`admin`, `internal`, or `external`) in `public.profiles` using server-controlled identity sources only, and block `external` users from internal views, admin panels, and privileged RPCs.
*   **Project-Scoped Client Access:** Restrict `external` users to non-deleted projects marked `is_shared = true` where their email is present in `public.project_users`, with no cross-tenant leakage via related tables (`profiles`, `task_dependencies`, `comments`, etc.).
*   **Task & Field Isolation:** Hide `visibility_scope = 'internal'` tasks from external users and enforce both read and write boundaries preventing external users from viewing or modifying Standard Bio internal fields (`sb_status`, `sb_priority`, `sb_owner`, `sb_note`, `response_sb`, `risk`, `risk_comment`, `execution_rank`, `priority`, `visibility_scope`, `template_notes`, and structural fields).
*   **Audited Admin Operations:** Restrict role changes, invites, email corrections, sign-in bans, and user deletions to `admin` users and record sensitive admin mutations in `public.audit_logs` via `write_audit_log`.
*   **Fail-Closed External Integrations:** Restrict `/api/mcp` to active (non-banned) internal/admin personal bearer tokens (`public.integration_tokens`), read-only tools, active non-deleted projects, and unconditional per-project opt-in (`projects.mcp_enabled = true`) across all token types.
*   **Safe Schema-Lag Resilience:** Limit runtime capability probes and column fallbacks strictly to additive UI features (such as board buckets or project lifecycle history); never drop security filters (`visibility_scope`, `mcp_enabled`, `project_users`) on schema fallback.

## Non-Goals

*   Introducing a separate Express, FastAPI, or GraphQL backend server (the product stays Next.js ↔ Supabase).
*   Multi-tenant customer self-administration or fine-grained custom RBAC beyond `admin` / `internal` / `external` and informational `project_users.role` (`internal` / `client`).
*   Write operations, multi-consumer `client_type` polymorphism (`second_brain`, `api`), or OAuth 2.1 Authorization Server support in `/api/mcp` Phase 1 (read-only MVP; write/OAuth support is deferred to Phase 2 design review).
*   Automated CI/CD execution of DDL statements against production Supabase (migrations remain manually applied in Supabase SQL Editor, though a read-only pre-deploy/CI schema-floor check for required security migrations is in scope).

## Critical User Journeys (CUJs)

### CUJ 1: External Client Signs In and Views/Edits Shared Project Tasks

*   **Given:** An external user (`client@example.com`, role `external`) is listed in `public.project_users` for a non-deleted shared project `P` (`is_shared = true`) containing both `internal_client` and `internal` tasks.
*   **When:** The user signs in via `/login` (or visits `/` or `/dashboard`), loads `/client`, edits a client-writable field (such as `CE Comments` — Client Engineer / Customer notes — or `status`), or runs a chat query/command via `POST /api/chat`.
*   **Then:**
    *   **Routing:** Middleware refreshes the session cookie; Server Components redirect `/` and `/dashboard` to `/client`.
    *   **App & Chat Projection:** `fetchTasks("client", P)` selects client-safe column sets (see Appendix), filters rows with `isClientVisibleTask`, and strips internal-only task links via `sanitizeTaskForExternal`; `/api/chat` selects client-safe compact column sets and filters rows before passing them to the LLM. *(As-built defects: `CLIENT_*_SELECT_BASE` omits `visibility_scope` on fallback, `payloadToRow(payload, "client")` still copies `intervention_hours`, `parent_task_id`, `project_id`, `bucket_id`, and `board_label_ids`, `rowToTask` retains `template_notes`, and `/api/chat` `completeTask` allows omitting `projectId` — see Risks #2 and #5.)*
    *   **Database Enforcement:** Postgres RLS (`060`) restricts rows to `visibility_scope = 'internal_client'` in accessible shared projects, and `guard_external_task_update()` (introduced in `060`, extended in `062`) rejects direct PostgREST `UPDATE` mutations to a subset of guarded SB columns. *(As-built defects: direct PostgREST `SELECT` still returns SB columns on visible rows, and `BEFORE INSERT` + 15 columns remain unguarded — see Risks #2 and #3.)*

### CUJ 2: Internal Staff Manages Internal-Only Tasks and Execution Order

*   **Given:** A Standard Bio employee (`staff@standard.bio`, role `internal` via `NEXT_PUBLIC_COMPANY_EMAIL_DOMAIN` or invite) signs in.
*   **When:** The user accesses `/dashboard`, `/today` (internal daily focus view), `/internal`, `/internal/templates`, or `/internal/archived`, creates an `internal` task, updates `sb_note` / `sb_status` / `execution_rank`, or attempts to open `/admin`.
*   **Then:** `requireInternalAccess` (or inline `isInternal` checks) grants access to internal routes; `is_internal_user()` grants full task and template access under RLS; attempting `/admin` redirects to `/dashboard` via `requireAdminAccess`.

### CUJ 3: Admin Manages User Roles, Access Bans, Email Corrections, and Deletions

*   **Given:** An `admin` user opens `/admin` or `/admin/users`.
*   **When:** The admin updates another user's role, creates an invite, corrects a user's email, blocks/restores sign-in, or deletes a user account.
*   **Then:** Server Actions in `frontend/src/app/admin/actions.ts` enforce `assertAdmin()`, prevent self-modification and last-admin lockout (`updateUserRoleAction` delegates last-admin enforcement to `admin_update_user_role`), invoke `SECURITY DEFINER` RPCs (`admin_update_user_role`, `admin_create_invite`, `admin_update_user_email`, `admin_set_user_access`) or Supabase Auth Admin APIs via `createServiceRoleClient()`, and record audit entries via `write_audit_log` / `recordAdminAuditLog`.

### CUJ 4: Internal User Connects Claude via Read-Only MCP

*   **Given:** An admin applies migration `063`, sets `projects.mcp_enabled = true` on `INT_SB_Workspace` (internal Standard Bio test project), and runs `npm run create-integration-token` for an active `internal`/`admin` user (`sbtm_...` token stored as SHA-256 hash).
*   **When:** Claude sends JSON-RPC 2.0 `POST /api/mcp` requests (`list_projects`, `list_tasks`, `get_task`, `list_changes`) with `Authorization: Bearer sbtm_...`.
*   **Then:** `authenticateIntegrationToken` validates prefix, SHA-256 hash, non-revoked/non-expired state, `isInternal(profile.role)`, and `"read"` scope; `listAccessibleProjects` filters to active (`project_status = 'active'`, `deleted_at IS NULL`) projects opted in via `mcp_enabled = true` (intersected with `allowed_project_ids` if set); write or unknown tools return JSON-RPC `-32601`. *(As-built defects: non-`claude_mcp` token types bypass `mcp_enabled = true`, missing `mcp_enabled` falls back to `!row.is_shared`, and banned users' tokens remain valid — see Risk #6.)*

## Technical Plan (Architecture)

### System Architecture & Enforcement Boundaries

The system uses a layered trust model with four distinct enforcement boundaries:

```text
+-----------------------------------------------------------------------------+
| Browser / External Client                                                   |
|  - Next.js Client Components (anon key + user JWT cookie)                   |
|  - Claude / MCP client (Authorization: Bearer sbtm_...)                     |
+----------------------+-------------------------------+----------------------+
                       |                               |
                       v                               v
+--------------------------------------+  +-----------------------------------+
| Next.js Edge Middleware              |  | Direct Browser -> Supabase        |
| (frontend/src/middleware.ts)         |  | PostgREST (anon key + user JWT)   |
| - Refreshes Supabase session cookies |  | - tasks, projects, comments,      |
| - Redirects unauthenticated users    |  |   areas, activity_logs, etc.      |
|   on protected prefixes to /login    |  | - Governed by Postgres RLS        |
| - NO role checks in middleware       |  |   + guard_external_task_update()  |
+------------------+-------------------+  +-----------------+-----------------+
                   |                                        |
     +-------------+-------------+                          |
     v                           v                          |
+---------------------------+  +-------------------------+  |
| Server Components &       |  | Next.js API Routes      |  |
| Server Actions            |  | - /api/chat (user JWT,  |  |
| - requireAdminAccess()    |  |   client/internal mode) |  |
| - requireInternalAccess() |  | - /api/access/session   |  |
| - assertAdmin()           |  | - /api/admin/delete-user|  |
| - Auth Admin Service Role |  |   (admin + secret + SR) |  |
|   (SR: delete/email/ban)  |  | - /api/mcp (Bearer      |  |
+-------------+-------------+  |   token + SR bypass)    |  |
              |                +------------+------------+  |
              v                             v               v
+-----------------------------------------------------------------------------+
| Supabase Auth + Postgres                                                    |
| - Role bootstrap: ensure_user_profile() -> admin | internal | external      |
| - SECURITY DEFINER helpers: is_admin(), is_internal_user(),                 |
|   can_access_project() (prevents profiles RLS recursion; migration 045/060) |
| - Table RLS: profiles, invites, audit_logs, projects, project_users, tasks, |
|   task_dependencies, project_templates, integration_tokens                  |
| - Column write guard: trg_guard_external_task_update (BEFORE UPDATE,        |
|   introduced in 060, extended in 062)                                       |
| - Audit log writer: write_audit_log() (revoked from anon/authenticated)     |
+-----------------------------------------------------------------------------+
```

### Component & Responsibility Mapping

1. **Identity & Role Assignment (`supabase/migrations/003`, `004`, `005`, `frontend/src/lib/roles.ts`, `frontend/src/lib/profiles-server.ts`)**
   - `ensure_user_profile(user_email, company_domain)` assigns roles in priority order: first profile → `admin`, pending `public.invites` row → invited role, email matching `company_domain` → `internal`, otherwise → `external`. Migration `005` derives `normalized_email` strictly from `auth.users` (ignoring the legacy `user_email` parameter), **but still trusts the caller-supplied `company_domain` parameter** from `authenticated` PostgREST callers (see Risk #1). If `NEXT_PUBLIC_COMPANY_EMAIL_DOMAIN` is unset in the frontend, both `labels.ts` and `profiles-server.ts` fall back to `"yourcompany.com"`.
   - `profiles` RLS (`003`, `045`) denies direct client writes; reads use `SECURITY DEFINER` helpers `is_admin()` and `is_internal_user()` to avoid recursive policy evaluation on `public.profiles`.
2. **Route & Action Gating (`frontend/src/middleware.ts`, `frontend/src/lib/profiles-server.ts`, `frontend/src/app/admin/actions.ts`)**
   - `middleware.ts` refreshes auth cookies and blocks anonymous access to `/dashboard`, `/today`, `/admin`, `/internal`, `/client`, and `/share`.
   - Server Components enforce role gates (`requireAdminAccess`, `requireInternalAccess`, and inline `isInternal` checks) per page; shared `layout.tsx` subtree guards do not yet exist under `app/admin/` or `app/internal/`.
   - Admin Server Actions gate mutations with `assertAdmin()`, enforce self-protection and last-admin checks (`updateUserRoleAction` delegates last-admin enforcement to `admin_update_user_role`), invoke `SECURITY DEFINER` RPCs where available, use `createServiceRoleClient()` directly for Auth user deletion and Auth email updates, and fall back to the Auth Admin API for access bans only on pre-`059` databases.
   - Audit logging uses `public.write_audit_log()` (revoked from `public`, `anon`, `authenticated`), called inside admin RPCs (`004`, `053`, `064`) and via service-role helper `recordAdminAuditLog` (`frontend/src/lib/admin/audit.ts`, which silently skips logging if `write_audit_log` is missing).
3. **Client/Internal Task Isolation (`frontend/src/lib/tasks/db-mapper.ts`, `labels.ts`, `visibility.ts`, `api.ts`, `frontend/src/app/api/chat/route.ts`, `supabase/migrations/014`, `037`, `060`, `062`)**
   - **Frontend query & payload filtering:** Client mode selects `CLIENT_TASK_SELECT_COLUMN_SETS` (omitting SB columns; however `CLIENT_TASK_SELECT_BASE` omits `visibility_scope`), filters rows with `isClientVisibleTask`, strips internal links via `sanitizeTaskForExternal`, and filters `UI_TO_COLUMN` keys to `CLIENT_WRITABLE_FIELDS` in `payloadToRow`. *(As-built defect: `payloadToRow(payload, "client")` still copies `intervention_hours`, `parent_task_id`, `project_id`, `bucket_id`, and `board_label_ids`, and `rowToTask` leaves `template_notes` intact.)*
   - **Chat route (`/api/chat`):** Resolves `mode` server-side from `getCurrentUserRoleServer()`, selects `CLIENT_COMPACT_TASK_SELECT_COLUMN_SETS` in client mode, filters rows via `.eq("visibility_scope", "internal_client")` and `filterClientVisibleCompactRows`, and projects through `toCompactTaskHeader(..., { mode })`. *(As-built defects: `CLIENT_COMPACT_TASK_SELECT_BASE` omits `visibility_scope` and fails open; `completeTask` updates tasks across all accessible projects when `projectId` is omitted and wraps the `UPDATE` inside `selectWithColumnFallback()`.)*
   - **Database enforcement:** Migration `060` enforces row-level access via `is_internal_user() OR (coalesce(visibility_scope, 'internal_client') = 'internal_client' AND can_access_project(project_id))` on `SELECT`/`INSERT`/`UPDATE` and `is_internal_user()` on `DELETE`, and introduced `BEFORE UPDATE` trigger `guard_external_task_update()` (extended in `062` to include `execution_rank`) raising `42501` if a non-internal user alters guarded SB columns.
4. **External Integrations (`/api/mcp`, `frontend/src/lib/integrations/`, `supabase/migrations/063`)**
   - Uses `SUPABASE_SERVICE_ROLE_KEY` (SR) on the server to validate SHA-256 hashed `sbtm_...` tokens in `public.integration_tokens`, enforce `isInternal(profile.role)`, check token scope/expiry/revocation, and filter projects by `deleted_at IS NULL`, `project_status = 'active'` (when present), and optional `allowed_project_ids`.
   - **As-built gaps:** Migration `063` defines speculative `client_type` values (`second_brain`, `api`) and an unused `'write'` scope beyond Phase 1. `isProjectEligibleForPrincipal()` (`readService.ts:61-69`) checks `mcp_enabled === true` only when `clientType === "claude_mcp"`, allowing `'second_brain'`/`'api'` tokens to bypass `mcp_enabled` and falling back to `!row.is_shared` when `mcp_enabled` is absent. `authenticateIntegrationToken()` does not check `auth.users` ban state, and banning a user does not revoke `integration_tokens`. Target Phase 1 contract: remove `client_type`-dependent branching, fail closed (`false`) if `mcp_enabled` is missing or not `true`, revoke tokens on ban, and verify ban state on every token auth.
5. **Schema-Drift Resilience (`frontend/src/lib/supabase/schemaCapabilities.ts`, `schemaFallback.ts`)**
   - Probes 6 feature capability flags via 7 parallel `limit(0)` PostgREST queries (`projectLifecycle` runs 2 probes: `projects.deleted_at` and `project_lifecycle_events`; `projectUsers`, `taskHierarchy`, `templatePlatform`, `accessCenter`, `boardBuckets` run 1 probe each), cached in browser memory only (not shared with Next.js API routes or Server Actions). Queries retry with narrower column lists on missing-column errors (`42703` / PostgREST schema cache).

### Trust Boundary Inventory (External-Reachable Surfaces)

| Surface / Table | Reachable by `external`? | Primary Enforcement Mechanism | Current Audit Status |
| --- | --- | --- | --- |
| `public.profiles` | Direct PostgREST (`SELECT`) | RLS (`003`, `045`) + `ensure_user_profile` RPC (`005`) | **Defect Found** (`045` comment-author policy leaks cross-tenant profiles; `005` trusts caller `company_domain`) |
| `public.projects` | Direct PostgREST (`SELECT`) | RLS (`037`, `060` `can_access_project()`) | **Defect Found** (`can_access_project()` omits `deleted_at IS NULL` and fails open if `project_users` absent) |
| `public.project_users` | Direct PostgREST (`SELECT`) | RLS (`037`) — email-based join; `role` column is informational only | **Audited** (email-coupling risk noted in Risk #8) |
| `public.tasks` | Direct PostgREST (`SELECT`/`INSERT`/`UPDATE`) | RLS (`060`) + `guard_external_task_update` (`060`/`062`) + app mapper | **Defect Found** (column-level `SELECT` exposure, partial `UPDATE`/no `INSERT` guard, `payloadToRow`/`rowToTask` leaks) |
| `public.task_dependencies` | Direct PostgREST (`SELECT`) | RLS (`060`) | **Defect Found** (`060:205-208` omits `visibility_scope = 'internal_client'` check on linked tasks) |
| `public.comments` | Direct PostgREST | RLS (`015`–`037` series) | **Needs Audit** (verify `type = 'internal'` vs `'client'` and project-scope enforcement) |
| `public.areas` | Direct PostgREST | RLS | **Needs Audit** |
| `public.activity_logs`, `project_activity`, `user_notifications` | Direct PostgREST | RLS | **Needs Audit** |
| `public.conversations`, `public.messages` | Direct PostgREST / `/api/chat` | RLS | **Needs Audit** |
| `public.project_buckets`, `public.project_board_labels` | Direct PostgREST | RLS (`057`) | **Needs Audit** |
| `public.project_templates`, `invites`, `audit_logs`, `integration_tokens` | Blocked for `external` | RLS (`is_internal_user()` / `is_admin()` / service role) | **Audited** (contingent on migrations `003`, `004`, `048`, `063` applied in prod) |
| `/client` | Next.js App Router | Session middleware + client-mode queries | **Audited** (inherits `tasks` mapper & fallback defects) |
| `/share/project/[id]` | Next.js App Router | Session middleware + project access check | **Needs Audit** |
| `POST /api/chat` | Next.js API Route (user JWT) | Server-side role lookup + `compactColumns.ts` | **Defect Found** (fail-open `BASE` fallback, `completeTask` cross-project `UPDATE`, no rate limit/spend cap) |
| `POST /api/access/session` | Next.js API Route (user JWT) | Session check | **Needs Audit** |
| `POST /api/admin/delete-user` | Blocked for `external` | Admin session + `ADMIN_DELETE_SECRET` + SR | **Audited** (`TEMPORARY`; scheduled for retirement) |
| `POST /api/mcp` | Blocked for `external` (Bearer token) | `authenticateIntegrationToken` + `readService.ts` (SR) | **Defect Found** (`mcp_enabled` bypass on non-`claude_mcp`, banned-user tokens persist, cursor data-loss bug) |

## Alternatives Considered

### Alternative A: Dedicated Backend API Layer (All Reads/Writes Routed Through Next.js API Routes or Separate Service)

*   **Pros:** Full server-side control over column projection for external users (eliminating direct PostgREST column over-fetching), centralized authorization and audit logging in one runtime, and no reliance on browser-to-PostgREST RLS complexity.
*   **Cons:** Doubles the API surface to build and maintain for task CRUD, realtime subscriptions, comments, and board/Gantt operations; introduces extra server latency and serverless execution cost on Vercel; violates the existing architectural constraint of avoiding a separate backend service.
*   **Reason for Rejection:** Rejected in the as-built system to keep operational footprint minimal on Vercel + Supabase, though the trade-off leaves column-level `SELECT` protection on `public.tasks` unresolved for direct PostgREST callers.

### Alternative B: Enforce Role Gates Inside Next.js Edge Middleware (`middleware.ts`)

*   **Pros:** Centralizes `/admin` and `/internal` route blocking at the edge before any page component renders.
*   **Cons:** Requires an extra Supabase database/RPC lookup (`profiles` / `is_admin()`) on every matched navigation request in Edge middleware, increases cold-start latency, and still cannot protect direct browser-to-PostgREST calls.
*   **Reason for Rejection:** Not adopted in the as-built system (`middleware.ts` is kept session-only to handle cookie refresh and anonymous `/login` redirects), delegating role gating to Server Components (`requireAdminAccess` / `requireInternalAccess`). *(See Alternative E for centralizing Server Component checks via `layout.tsx` subtree guards.)*

### Alternative C1: Split SB-Internal Task Fields Into a Separate `task_internal_details` Table

*   **Pros:** Achieves database-enforced column isolation under Postgres RLS (external users have zero `SELECT`/`INSERT`/`UPDATE` permission on `task_internal_details`), removes trigger-based column guards on `public.tasks`, and blocks accidental SB-internal-field leakage at the Postgres RLS layer.
*   **Cons:** Requires schema migration, data backfill, joined queries across `api.ts`, `db-mapper.ts`, templates, and MCP serializers, plus dual-table write orchestration and fallback compatibility while production lags.
*   **Reason for Rejection:** Rejected as over-engineered for the current single-table `public.tasks` architecture (YAGNI guardrail: high migration and query churn compared to Alternative C2).

### Alternative C2: Restricted Client SQL View / `SECURITY DEFINER` RPCs + `BEFORE INSERT OR UPDATE` JSONB Allowlist Trigger (Recommended)

*   **Pros:** Enforces column-level read and write isolation in Postgres while keeping internal task CRUD, templates, and Realtime 100% single-table on `public.tasks`. If `/client` does not require Supabase Realtime on `public.tasks`, restricting direct `public.tasks` RLS to `public.is_internal_user()` and serving `/client` via 2–3 narrow `SECURITY DEFINER` RPCs eliminates direct external table access altogether; if `/client` requires Realtime, exposing a client SQL view plus inverting `guard_external_task_update()` into a `BEFORE INSERT OR UPDATE` default-deny JSONB allowlist trigger (`CLIENT_WRITABLE_FIELDS` + audit columns) closes both read and write gaps with minimal diff.
*   **Cons:** Requires routing `/client` task queries/mutations through the narrow view or RPC boundary and applying one new SQL migration in production.
*   **Status:** Recommended target remediation for Risk #2 and Risk #3 (selection between RPCs vs. view + trigger gated on Open Question #1).

### Alternative D: OAuth 2.1 User-JWT Flow for `/api/mcp` Instead of Service-Role Personal Tokens

*   **Pros:** Eliminates `SUPABASE_SERVICE_ROLE_KEY` usage from `/api/mcp`, executes all MCP queries under Postgres RLS with the user's identity, and supports browser-based Claude.ai custom connectors natively.
*   **Cons:** Requires operating OAuth 2.1 metadata/PKCE/token-exchange infrastructure or Supabase Auth OAuth Server integration, significantly delaying Phase 1 read-only validation with Claude Desktop.
*   **Reason for Rejection:** Deferred to Phase 2 in favor of SHA-256 hashed personal tokens (`public.integration_tokens`) checked server-side in `frontend/src/lib/integrations/auth.ts`.

### Alternative E: Next.js Server `layout.tsx` Subtree Guards & Pre-Deploy Schema-Floor Check (Recommended)

*   **Pros:** Adding `frontend/src/app/admin/layout.tsx` (`requireAdminAccess()`) and `frontend/src/app/internal/layout.tsx` (`requireInternalAccess()`) centralizes subtree gating in Server Components with zero Edge DB latency and zero `auth.users.raw_app_meta_data` role duplication. Adding a read-only pre-deploy/CI schema-floor check verifies required security migrations (`003`/`004`/`053`/`060`/`062`/`063`/`064`) exist before deploy without automating DDL execution.
*   **Cons:** Next.js layouts do not re-run on soft client-side navigation between sibling pages, so leaf checks and Postgres RLS remain defense-in-depth layers.
*   **Status:** Recommended target remediation for Risk #4 and Risk #7.

### YAGNI Guardrails (Explicitly Avoided)

To prevent over-engineering during remediation, the following high-churn approaches are explicitly rejected: splitting `public.tasks` into `task_internal_details`, duplicating `profiles.role` into `auth.users.raw_app_meta_data`, building a custom runtime schema-contract monitoring framework, rewriting Phase 1 `/api/mcp` into PL/pgSQL RPCs, and adding a materialized `wbs_number` column solely for MCP WBS formatting.

## Non-Functional Requirements (Risks, Limits & Mitigations)

### Security & Privacy Risks

1. **Caller-Controlled `company_domain` Privilege Escalation in `ensure_user_profile` (Critical Risk):**
   - *Failure mode:* Although migration `005` derives `normalized_email` from `auth.users` (ignoring legacy `user_email`), both `003` and `005` accept `company_domain` as a caller-supplied argument from `authenticated` PostgREST callers. Any newly signed-up external user (`attacker@evil.com`) who calls `POST /rest/v1/rpc/ensure_user_profile` with `{"company_domain": "evil.com"}` before their profile row exists is assigned `role = 'internal'`.
   - *Current mitigation:* None at the database layer.
   - *Required remediation:* Remove caller-supplied `user_email` and `company_domain` parameters via a new migration; derive email strictly from `auth.users` and read the allowed company domain from server-controlled Postgres configuration (or an `auth.users` signup trigger).
2. **Direct PostgREST Column Leakage on Shared Tasks & Mapper Leaks (High Risk):**
   - *Failure mode:* Because `060` RLS only filters rows (`visibility_scope = 'internal_client'`), any external user with a valid JWT can call `GET /rest/v1/tasks?select=id,title,sb_note,risk_comment,sb_status,sb_owner,response_sb,execution_rank` and read all SB-internal columns on shared tasks. Additionally, `rowToTask` retains `template_notes` in client mode.
   - *Current mitigation:* None at the database layer; UI (`CLIENT_TASK_SELECT_COLUMN_SETS`) and `/api/chat` (`CLIENT_COMPACT_TASK_SELECT_COLUMN_SETS`) omit SB columns at the app layer only.
   - *Required remediation:* Strip `template_notes` in `rowToTask("client")` immediately and implement Alternative C2 (`SECURITY DEFINER` RPCs or restricted client view).
3. **Incomplete Write Guard, Missing `INSERT` Guard & `payloadToRow` Structural Leaks (High Risk):**
   - *Failure mode:* `guard_external_task_update()` (`060`/`062`) runs only `BEFORE UPDATE` (no `BEFORE INSERT` guard) and omits 15+ non-client-writable columns (`sb_priority`, `priority`, `registration_date`, `is_milestone`, `is_critical`, `template_notes`, `bucket_id`, `board_label_ids`, `parent_task_id`, `links`, `task_number`, `created_by`, `acknowledged_by`, `acknowledged_at`, `source_template_task_id`). Furthermore, `payloadToRow(payload, "client")` (`db-mapper.ts:230-250`) unconditionally copies `intervention_hours`, `parent_task_id`, `project_id`, `bucket_id`, and `board_label_ids`.
   - *Current mitigation:* Partial `BEFORE UPDATE` denylist on 9 columns (`060`/`062`) and partial `UI_TO_COLUMN` filtering in `payloadToRow`.
   - *Required remediation:* Gate structural fields in `payloadToRow(payload, "client")` immediately and invert `guard_external_task_update()` into a `BEFORE INSERT OR UPDATE` default-deny JSONB allowlist trigger (or enforce writes strictly through `SECURITY DEFINER` RPCs per Alternative C2).
4. **Cross-Tenant & Cross-Table RLS Leaks (`profiles`, `task_dependencies`, `can_access_project`) (High Risk):**
   - *Failure mode:* `"Read profiles for visible comments"` (`045:39-54`) exposes `public.profiles` rows (email, role, display name) for authors of any `comments.type = 'client'` row across unrelated customer projects with no `can_access_project()` check. `"Scoped users read task dependencies"` (`060:205-208`) checks only `can_access_project(project_id)`, leaking existence/IDs of `visibility_scope = 'internal'` tasks. `can_access_project()` (`060:73-90`) omits `pr.deleted_at IS NULL` (allowing access to soft-deleted projects) and fails open to all `is_shared = true` projects if `public.project_users` is absent.
   - *Current mitigation:* None at the database layer.
   - *Required remediation:* Add a hardening migration scoping `profiles` comment-author reads to `can_access_project()`, requiring `visibility_scope = 'internal_client'` on both tasks in `task_dependencies`, adding `pr.deleted_at IS NULL` to `can_access_project()`, and returning `false` if `project_users` is absent; audit all remaining `Needs Audit` tables in the Trust Boundary Inventory.
5. **Fail-Open Schema Fallbacks & `/api/chat` Cross-Project Bulk Mutation (High Risk):**
   - *Failure mode:* `CLIENT_COMPACT_TASK_SELECT_BASE` and `CLIENT_TASK_SELECT_BASE` omit `visibility_scope`. On fallback, `/api/chat` skips `.eq("visibility_scope", "internal_client")` and `isClientVisibleTask(undefined)` returns `true` (fail-open), exposing and allowing mutation of internal-only tasks. Separately, `/api/chat` `completeTask` treats `projectId` as optional, executing `UPDATE public.tasks ... WHERE task_number = taskId` across **all** accessible projects (since `task_number` is per-project `1..M`), and wraps the `UPDATE` inside `selectWithColumnFallback()`.
   - *Current mitigation:* None when fallback triggers or when `projectId` is omitted in chat commands.
   - *Required remediation:* Keep `visibility_scope` mandatory in all client select sets (fail closed if missing), require `projectId` (or task UUID) for `/api/chat` `completeTask`, and never execute write mutations inside `selectWithColumnFallback()`.
6. **Service-Role Blast Radius, `mcp_enabled` Bypass & Banned-User Token Persistence in `/api/mcp` (High Risk):**
   - *Failure mode:* `/api/mcp` executes with `SUPABASE_SERVICE_ROLE_KEY`, bypassing all Postgres RLS. `isProjectEligibleForPrincipal()` (`readService.ts:61-69`) checks `mcp_enabled === true` only for `client_type === "claude_mcp"`, bypassing opt-in for `'second_brain'` and `'api'` tokens, and falls back to `!row.is_shared` when `mcp_enabled` is absent. Banning a user via `admin_set_user_access` (`064`) or `setAuthUserDenied` never revokes `public.integration_tokens`, and `authenticateIntegrationToken()` does not check `auth.users` ban state. Additionally, `create-integration-token.ts` sets `created_by` to the token owner's profile ID rather than the provisioning admin.
   - *Current mitigation:* Read-only Phase 1 tool list, SHA-256 token hashing, `isInternal(profile.role)` check, and unit tests (`mcpReadOnly.test.ts`); however, `mcp_enabled` enforcement and ban checks are incomplete as noted above.
   - *Required remediation:* Enforce `mcp_enabled === true` unconditionally across all tokens (fail closed if missing), revoke active tokens on user ban, check ban state in `authenticateIntegrationToken()`, and remove unused `client_type` polymorphism.
7. **Production Schema Lag Nullifying Hardened RLS (High Risk):**
   - *Failure mode:* Code deploys via Vercel push to `main`, while SQL migrations are applied manually. As of the 2026-11-27 audit, production (`albelxghvdxwooskyzfe`, Supabase production project ref) lacked migrations `003`/`004` (`invites`, `audit_logs`, `write_audit_log`) and `060`/`062` (hardened task RLS and `guard_external_task_update`), leaving permissive earlier task policies (`014`/`037` series) active.
   - *Current mitigation:* None at runtime until catch-up SQL (`supabase/fixes/apply_missing_prod_migrations.sql`) is manually applied in Supabase; `schemaCapabilities.ts` avoids UI crashes but does not enforce missing RLS or audit logging.
   - *Required remediation:* Verify live production status and apply `003`/`004`/`053`/`060`/`062`/`063`/`064`, then add a read-only pre-deploy/CI schema-floor check (Alternative E).
8. **Role Checks Distributed Across Page Components Instead of Layout Subtree Guards (Medium Risk):**
   - *Failure mode:* Because `middleware.ts` checks only authentication and `/internal` / `/admin` lack shared `layout.tsx` guards, a newly added sub-route under `/admin/*` or `/internal/*` could render to external users if its `page.tsx` omits `requireAdminAccess()` / `requireInternalAccess()`.
   - *Current mitigation:* Convention in `CONSTITUTION.md` and manual code review; Postgres RLS still blocks internal data reads once `060` is applied.
   - *Required remediation:* Add `frontend/src/app/admin/layout.tsx` and `frontend/src/app/internal/layout.tsx` subtree guards (Alternative E).
9. **Email-Based Project Membership Coupling (`project_users.email`) (Low-Medium Risk):**
   - *Failure mode:* `project_users` joins on `lower(email)` instead of `profiles.id` (`uuid`). If an external user's email changes outside `admin_update_user_email` (`053`), membership silently breaks or could attach to a re-registered email.
   - *Current mitigation:* Admin email correction RPC (`053`) updates `profiles`, `project_users`, `invites`, `tasks.updated_by`, and `audit_logs` together. *(Future hardening option: add nullable `user_id uuid` to `project_users` auto-claimed in `ensure_user_profile()`.)*
10. **Admin Action Fragility, Dual Ban Paths & Temporary Delete Route (Low-Medium Risk):**
    - *Failure mode:* User-access bans run across dual SQL (`059`/`064` `UPDATE auth.users`) and Auth Admin API (`user-access.ts`) paths; `POST /api/admin/delete-user` (`TEMPORARY`) relies on static `ADMIN_DELETE_SECRET`; `createServiceRoleClient()` lives inside `lib/admin/delete-auth-user.ts` (inverted import from `/api/mcp`); `updateUserEmailAction` does not check Auth rollback errors; `loadAdminTarget` has a TOCTOU last-admin race; `recordAdminAuditLog` silently skips when `write_audit_log` is missing; `listDeniedUserIds` paginates `auth.admin.listUsers` unboundedly; legacy `frontend/src/lib/supabase.ts` remains alongside SSR clients.
    - *Current mitigation:* `/api/admin/delete-user` fails closed (`503`) if `ADMIN_DELETE_SECRET` is unset, requires signed-in admin + non-self target, and calls `recordAdminAuditLog`.
    - *Required remediation:* Consolidate user bans onto Auth Admin API + `recordAdminAuditLog`, retire `/api/admin/delete-user`, relocate `createServiceRoleClient()` to `frontend/src/lib/supabase/serviceRole.ts`, bound `listDeniedUserIds` pagination, and check Auth rollback errors.

### Performance, Operational & Rollback Constraints

1. **Schema Capability Probing Overhead:**
   - *Current behavior:* `getSchemaCapabilities()` runs 7 parallel `limit(0)` PostgREST probes once per browser session and caches results in browser memory (`schemaCapabilities.ts`); Next.js API routes and Server Actions do not share this cache.
   - *Mitigation:* Keep probes strictly scoped to additive UI capabilities and retire probes once production reaches a verified schema floor.
2. **Manual Migration Rollout & Rollback:**
   - *Current behavior:* Because Vercel and Supabase deploy independently, schema changes must follow expand-and-contract (additive before destructive) rollouts; rolling back destructive SQL requires manual inverse SQL in Supabase SQL Editor.
   - *Mitigation:* Require idempotent, expand-first migrations and add a read-only pre-deploy schema-floor check for security migrations.
3. **MCP Pagination Correctness, Query Scans & Serverless Lifecycle:**
   - *Current behavior:* `listProjectChanges` (`readService.ts:296-344`) orders `updated_at DESC` with `.limit(limit)` and advances `next_cursor` to the newest timestamp—silently dropping older changed tasks whenever more than `limit` tasks change since `since` (and re-emitting boundary rows via `.gte`). `assertAccessibleProject()` fetches all rows of `projects` to validate one project ID; `getTaskDetails` and `listProjectChanges` run `SELECT *` on full project task lists to compute Work Breakdown Structure (WBS) `display_number` values; `last_used_at` uses an unawaited promise that Vercel serverless can terminate on response flush.
   - *Mitigation:* Switch `listProjectChanges` to ascending `(updated_at, id)` keyset pagination, query single projects by ID in `assertAccessibleProject()`, project only `(id, parent_task_id, task_number)` for WBS calculation, and schedule `last_used_at` via Next.js `after()` (or await it).
4. **API Rate Limits & AI Spend Controls:**
   - *Current behavior:* Neither `/api/chat` nor `/api/mcp` enforces per-user/per-token rate limiting, request quotas, or OpenAI spend caps; authenticated external clients can trigger unbounded `OPENAI_API_KEY` usage via `/api/chat`.
   - *Mitigation:* Add sliding-window rate limits per user/token on `/api/chat` and `/api/mcp` and enforce daily OpenAI spend/token budgets at the API boundary.

## Open Questions

1. **Does `/client` require Supabase Realtime subscriptions on `public.tasks`?** The answer selects between the two Alternative C2 database-enforced column boundaries: if **no**, restrict direct `public.tasks` RLS to `public.is_internal_user()` and expose `/client` through 2–3 narrow `SECURITY DEFINER` RPCs; if **yes**, expose a restricted client SQL view plus a `BEFORE INSERT OR UPDATE` JSONB allowlist trigger covering only `CLIENT_WRITABLE_FIELDS` + audit columns.
2. **Should `/api/mcp` remain on `SUPABASE_SERVICE_ROLE_KEY` after Phase 1?** Is service-role enforcement in TypeScript acceptable solely for Phase 1 read-only MCP (once B1/M1/M5 are fixed), or should Phase 2 writes require OAuth 2.1 user-JWT / RLS-scoped Postgres execution?
3. **What is the live migration status of production (`albelxghvdxwooskyzfe`) as of 2026-12-09?** Have migrations `003`/`004`/`053`/`060`/`062`/`063`/`064` been applied since the 2026-11-27 audit, or are permissive earlier policies still active in production?

## Appendix: Allowlists, RPCs & Migration Reference

*   **`CLIENT_WRITABLE_FIELDS` (`frontend/src/lib/tasks/labels.ts:53-64`):** Exact 10 UI keys permitted for client edits: `Issue` (`title`), `status` (`status`), `areaName` (`area_name`), `areaCode` (`area_code`), `Responsible` (`responsible`), `CE Comments` (`description` — Client Engineer / Customer notes), `Date Due` (`date_due`), `Intervention Date` (`intervention_date`), `Intervention Duration` (`intervention_hours`), and `Date Completed` (`date_completed`).
*   **`CLIENT_TASK_SELECT_COLUMN_SETS` (`frontend/src/lib/tasks/db-mapper.ts:99-112`):** 3 fallback tiers (`CLIENT_TASK_SELECT_FULL`, `CLIENT_TASK_SELECT_WITHOUT_BOARD`, `CLIENT_TASK_SELECT_BASE`). Full/without-board omit all SB columns (`sb_status`, `sb_priority`, `sb_owner`, `sb_note`, `response_sb`, `risk`, `risk_comment`, `priority`, `registration_date`, `execution_rank`, `template_notes`); `BASE` currently omits `visibility_scope` (defect tracked in Risk #5).
*   **`CLIENT_COMPACT_TASK_SELECT_COLUMN_SETS` (`frontend/src/lib/chatbot/compactColumns.ts:21-34`):** 3 fallback tiers for `/api/chat` client mode omitting SB columns (`sb_*`, `priority`); `BASE` currently omits `visibility_scope` (defect tracked in Risk #5).
*   **`sanitizeTaskForExternal` (`frontend/src/lib/tasks/taskLinks.ts`):** Strips task links marked internal-only from `task.links` before client rendering.
*   **`/api/chat` Mutation Commands (`frontend/src/app/api/chat/route.ts`):** Supports read queries plus `completeTask` (marks a task `Done` and sets `date_completed` via `UPDATE public.tasks`); currently lacks mandatory `projectId` scoping (Risk #5).
*   **`can_access_project()` & `visibility_scope` & `project_users.role`:** `visibility_scope` defaults to `'internal_client'` (visible to internal + authorized external users); `'internal'` hides rows from external users (`014`, `060`). `can_access_project(p_project_id)` (`060`) returns `true` for internal users or external users whose email appears in `project_users` for a shared (`is_shared = true`) project. `project_users.role` (`'internal' | 'client'`) is informational UI metadata only and is not evaluated by Postgres RLS.
*   **Key Migration Summary:**
    *   `003_harden_auth.sql` — `is_admin()`, `invites`, `audit_logs`, `write_audit_log()`, initial `profiles` RLS, `ensure_user_profile`, `admin_update_user_role`, `admin_create_invite`.
    *   `004_admin_rpc_fixes.sql` — Revokes `write_audit_log` from `public`/`anon`/`authenticated`; adds last-admin guard.
    *   `005_ensure_profile_auto.sql` — Updates `ensure_user_profile` to read email from `auth.users` (ignoring legacy `user_email`, though still accepting caller `company_domain`).
    *   `014_visibility_scope.sql` — Adds `tasks.visibility_scope` (`'internal_client'` default vs. `'internal'`).
    *   `037_project_sharing.sql` — Adds `projects.is_shared`, `project_users`, and initial shared-project policies.
    *   `045_fix_profiles_rls_recursion.sql` — Adds `SECURITY DEFINER` `is_internal_user()` to stop `profiles` RLS recursion; also adds overly broad `"Read profiles for visible comments"` policy (Risk #4).
    *   `053_admin_update_user_email.sql` — Atomic admin email-correction RPC across `profiles`, `project_users`, `invites`, `tasks.updated_by`, and `audit_logs`.
    *   `059_admin_user_access_control.sql` — Adds `admin_set_user_access` SQL RPC updating `auth.users.banned_until`.
    *   `060_harden_tasks_and_dependencies_rls.sql` — Adds `can_access_project()`, hardened `tasks`/`task_dependencies` RLS, and initial `guard_external_task_update()` trigger.
    *   `062_task_execution_rank.sql` — Adds `tasks.execution_rank` and extends `guard_external_task_update()` to protect it.
    *   `063_integration_tokens_and_mcp.sql` — Adds `projects.mcp_enabled` and `public.integration_tokens` for `/api/mcp`.
    *   `064_audit_user_access.sql` — Updates `admin_set_user_access` to write `audit_logs` via `write_audit_log` when present.

## Additional Resources

*   [`CONSTITUTION.md`](../../CONSTITUTION.md)
*   [`docs/MIGRATION_DEPENDENCY_MATRIX.md`](../MIGRATION_DEPENDENCY_MATRIX.md)
*   [`docs/MCP_PHASE1_WALTER_TEST_GUIDE.md`](../MCP_PHASE1_WALTER_TEST_GUIDE.md)
*   [`frontend/src/middleware.ts`](../../frontend/src/middleware.ts)
*   [`frontend/src/lib/profiles-server.ts`](../../frontend/src/lib/profiles-server.ts)
*   [`frontend/src/lib/roles.ts`](../../frontend/src/lib/roles.ts)
*   [`frontend/src/app/admin/actions.ts`](../../frontend/src/app/admin/actions.ts)
*   [`frontend/src/lib/admin/audit.ts`](../../frontend/src/lib/admin/audit.ts)
*   [`frontend/src/lib/admin/user-access.ts`](../../frontend/src/lib/admin/user-access.ts)
*   [`frontend/src/lib/tasks/db-mapper.ts`](../../frontend/src/lib/tasks/db-mapper.ts)
*   [`frontend/src/lib/tasks/visibility.ts`](../../frontend/src/lib/tasks/visibility.ts)
*   [`frontend/src/lib/tasks/labels.ts`](../../frontend/src/lib/tasks/labels.ts)
*   [`frontend/src/app/api/chat/route.ts`](../../frontend/src/app/api/chat/route.ts)
*   [`frontend/src/lib/chatbot/compactColumns.ts`](../../frontend/src/lib/chatbot/compactColumns.ts)
*   [`frontend/src/app/api/mcp/route.ts`](../../frontend/src/app/api/mcp/route.ts)
*   [`frontend/src/lib/integrations/auth.ts`](../../frontend/src/lib/integrations/auth.ts)
*   [`frontend/src/lib/integrations/readService.ts`](../../frontend/src/lib/integrations/readService.ts)
*   [`supabase/migrations/003_harden_auth.sql`](../../supabase/migrations/003_harden_auth.sql)
*   [`supabase/migrations/005_ensure_profile_auto.sql`](../../supabase/migrations/005_ensure_profile_auto.sql)
*   [`supabase/migrations/014_visibility_scope.sql`](../../supabase/migrations/014_visibility_scope.sql)
*   [`supabase/migrations/037_project_sharing.sql`](../../supabase/migrations/037_project_sharing.sql)
*   [`supabase/migrations/045_fix_profiles_rls_recursion.sql`](../../supabase/migrations/045_fix_profiles_rls_recursion.sql)
*   [`supabase/migrations/060_harden_tasks_and_dependencies_rls.sql`](../../supabase/migrations/060_harden_tasks_and_dependencies_rls.sql)
*   [`supabase/migrations/062_task_execution_rank.sql`](../../supabase/migrations/062_task_execution_rank.sql)
*   [`supabase/migrations/063_integration_tokens_and_mcp.sql`](../../supabase/migrations/063_integration_tokens_and_mcp.sql)
*   [`supabase/migrations/064_audit_user_access.sql`](../../supabase/migrations/064_audit_user_access.sql)

*Drafted & Resolved with EGM*
