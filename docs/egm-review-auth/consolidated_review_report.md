# Consolidated EGM Review Report (Stages 5–8)

**Source Document:** `C:\Users\aar20\Task_manager\docs\egm-review-auth\as_built_auth_isolation_spec.md` (Lines 1–220, `FeatureRange: 1..220`, `DetailedRange: N/A`)  
**Execution Scope:** Uninterrupted Stages 5–8 (Stage 9 skipped — no `## Detailed Implementation Plan` section exists in this as-built baseline specification)  
**GoldfishContext:** 23 workspace-internal files (passed to Stages 5, 7, and 8; omitted from Stage 6 Comprehension Test)

## Stage & Reviewer Status

| Stage | Report Artifact | Reviewers | Status |
| --- | --- | --- | --- |
| Stage 5: Initial Zoom Out | `docs/egm-review-auth/zoom_out_report.md` | `egm-zoom-out`, `egm-inventive-catalyst` | completed |
| Stage 6: Comprehension Test | `docs/egm-review-auth/comprehension_report.md` | `egm-comprehension` | completed |
| Stage 7: Critic Review | `docs/egm-review-auth/critic_report.md` | `egm-design`, `egm-structural`, `egm-style` | completed |
| Stage 8: Intermediate Zoom Out | `docs/egm-review-auth/intermediate_zoom_out_report.md` | `egm-zoom-out` (fresh instance) | completed |
| Stage 9: Implementation Readiness | *not run* | *not run* | skipped (`DetailedRange: N/A`) |

## Executive Verdict

**CRITICAL ARCHITECTURE & IMPLEMENTATION DEFECTS IDENTIFIED.** Independent Goldfish inspection across all four stages verified **8 Blocker** findings (6 live code/SQL security defects + 2 spec/scope defects), **9 Major** architectural, correctness, operational, and structural gaps, and **6 Nit** polish items.

The highest-severity codebase discoveries—confirmed directly in `frontend/src/` and `supabase/migrations/`—are:
1. **`/api/mcp` opt-in bypass & banned-user token persistence:** Non-`claude_mcp` tokens (`second_brain`, `api`) bypass `projects.mcp_enabled = true`, and banning an employee (`admin_set_user_access` / `setAuthUserDenied`) never revokes or blocks their `integration_tokens`.
2. **Cross-tenant & cross-table RLS leaks (`045`, `060`):** `"Read profiles for visible comments"` (`045`) leaks emails/roles/display names across unrelated customer projects; `"Scoped users read task dependencies"` (`060`) leaks internal-only task existence; `can_access_project()` (`060`) omits `pr.deleted_at IS NULL` and fails open if `project_users` is absent.
3. **Unverified caller-controlled `ensure_user_profile(user_email, company_domain)` RPC:** Authenticated clients pass `user_email` and `company_domain` as RPC parameters; Postgres enforcement must be verified and hardened to derive identity strictly from `auth.users` / server config.
4. **Fail-open schema-drift fallbacks & `/api/chat` cross-project mutation bug:** Dropping to `CLIENT_*_SELECT_BASE` omits `visibility_scope` (where `isClientVisibleTask(undefined)` returns `true`), `/api/chat` `completeTask` updates tasks across **all** accessible projects when `projectId` is omitted (and wraps an `UPDATE` inside a select-retry loop), and `payloadToRow(payload, "client")` still copies `parent_task_id`, `project_id`, `bucket_id`, `board_label_ids`, and `intervention_hours`.
5. **Single-table `public.tasks` column exposure & partial denylist trigger (`060`/`062`):** Direct PostgREST `SELECT` still exposes SB-internal columns on `internal_client` tasks, and `guard_external_task_update()` omits `BEFORE INSERT` plus 15+ non-client-writable columns.

*(Parent Fact-Check Note: Stage 7 `egm-design` and Stage 8 `egm-zoom-out` flagged `INTEGRATION_COMMENT_SELECT_COLUMN_SETS[1]` and `[2]` in `readService.ts` as identical duplicates containing `updated_at`; direct file verification and the unit test in `mcpReadOnly.test.ts` confirm line 29 already omits `updated_at`, so that sub-point is excluded from the action items below.)*

---

## Consolidated Action Items

### 🔴 Blockers (Must Resolve in Code/SQL & Spec Before Treating Isolation as Verified)

#### B1. Close `/api/mcp` `mcp_enabled` Bypass & Revoke/Block Tokens for Banned Users
- **Affected Files & Spec Lines:** `frontend/src/lib/integrations/readService.ts:47–70`, `frontend/src/lib/integrations/auth.ts:72–190`, `frontend/src/app/api/mcp/route.ts`, `frontend/src/lib/admin/user-access.ts:135–168`, `supabase/migrations/063_integration_tokens_and_mcp.sql`, `064_audit_user_access.sql`; Spec lines 25–26, 56–68, 128–129, 175–177.
- **Problem:**
  1. `isProjectEligibleForPrincipal()` only checks `row.mcp_enabled === true` when `principal.clientType === "claude_mcp"`, returning `true` unconditionally for `'second_brain'` and `'api'` tokens (exposing client-shared projects with `mcp_enabled = false`). Its missing-column fallback (`!row.is_shared`) also fails open on internal projects.
  2. Banning a user via `admin_set_user_access` (`064`) or `setAuthUserDenied` does not revoke `public.integration_tokens`, and `authenticateIntegrationToken()` checks only `public.profiles.role`, leaving banned staff with indefinite MCP access.
- **Required Action:**
  1. Enforce `row.mcp_enabled === true` unconditionally for all integration tokens on `/api/mcp` (or restrict `/api/mcp` strictly to `claude_mcp`), and return `false` (fail closed) if `mcp_enabled` is absent.
  2. Revoke active `public.integration_tokens` for `target_user_id` inside `admin_set_user_access` and `setAuthUserDenied`, and verify `auth.users` ban status (`isUserAccessDenied`) inside `authenticateIntegrationToken()`.

#### B2. Fix Cross-Tenant & Cross-Table RLS Leaks (`profiles`, `task_dependencies`, `can_access_project`) and Audit All PostgREST Tables
- **Affected Files & Spec Lines:** `supabase/migrations/045_fix_profiles_rls_recursion.sql:39–54`, `060_harden_tasks_and_dependencies_rls.sql:73–90,205–208`; Spec lines 18, 83–84, 95, 106–108, 120, 162–182.
- **Problem:**
  1. `"Read profiles for visible comments"` (`045`) allows any authenticated user to read `public.profiles` for anyone who authored any `comments.type = 'client'` row across unrelated customer projects.
  2. `"Scoped users read task dependencies"` (`060`) checks only `can_access_project(project_id)` without requiring `visibility_scope = 'internal_client'` on both linked tasks.
  3. `can_access_project()` (`060`) omits `pr.deleted_at IS NULL` and falls through to granting access to all `is_shared = true` projects if `public.project_users` is absent.
  4. Direct PostgREST tables (`comments`, `areas`, `activity_logs`, `project_activity`, `user_notifications`, `conversations`, `messages`, `project_buckets`, `project_board_labels`) and routes (`/api/access/session`, `/share/project/[id]`) are listed in the diagram/inventory with zero documented isolation audit.
- **Required Action:**
  1. Add a hardening migration that scopes `profiles` comment-author reads to `can_access_project()`, restricts `task_dependencies` reads to `internal_client` tasks on both ends, adds `pr.deleted_at IS NULL` to `can_access_project()`, and removes the fail-open missing-`project_users` fallback (returning `false`).
  2. Add a complete Trust Boundary Inventory table to the spec covering every PostgREST table and API/page route reachable by `external` users.

#### B3. Establish a Single Database-Enforced External Column Boundary on `public.tasks` (Read + `INSERT`/`UPDATE` Write Isolation)
- **Affected Files & Spec Lines:** `supabase/migrations/060_harden_tasks_and_dependencies_rls.sql`, `062_task_execution_rank.sql`, `frontend/src/lib/tasks/db-mapper.ts:99–258`, `frontend/src/lib/tasks/labels.ts`; Spec lines 23, 37–38, 47–48, 124–127, 136–140, 148–152, 163–168.
- **Problem:**
  1. Direct PostgREST `SELECT` on `public.tasks` exposes SB-internal columns on `internal_client` rows to any external JWT holder.
  2. `guard_external_task_update()` (`062`) is a partial `BEFORE UPDATE` denylist missing `BEFORE INSERT` and 15+ columns (`sb_priority`, `priority`, `registration_date`, `is_milestone`, `is_critical`, `template_notes`, `bucket_id`, `board_label_ids`, `parent_task_id`, `links`, `task_number`, `created_by`, `acknowledged_by`, `acknowledged_at`, `source_template_task_id`).
  3. `payloadToRow(payload, "client")` (`db-mapper.ts:230–250`) unconditionally copies `intervention_hours`, `parent_task_id`, `project_id`, `bucket_id`, and `board_label_ids`, and `rowToTask` maps `template_notes` without deleting it in client mode—contradicting the spec.
  4. Open Question #1 proposes column-level `REVOKE`/`GRANT` on `public.tasks`, which is impossible under Supabase's shared `authenticated` role.
- **Required Action:**
  1. Fix `payloadToRow` / `rowToTask` immediately to gate structural fields and `template_notes` in client mode.
  2. Choose the minimal database-enforced boundary (avoiding over-engineering like splitting `public.tasks` into `task_internal_details`):
     - *If `/client` does not require Supabase Realtime on `public.tasks`:* Restrict direct `public.tasks` RLS to `public.is_internal_user()` and expose `/client` reads/writes through 2–3 narrow `SECURITY DEFINER` RPCs (keeping internal CRUD/Realtime 100% single-table).
     - *If `/client` requires Realtime:* Expose client reads via a scoped view/RPC and invert `guard_external_task_update` into a `BEFORE INSERT OR UPDATE` **default-deny JSONB allowlist trigger** permitting only `CLIENT_WRITABLE_FIELDS` + system audit columns.
  3. Remove the impossible `REVOKE`/`GRANT` option from Open Question #1 and split Alternative C accurately.

#### B4. Audit & Harden `ensure_user_profile(user_email, company_domain)` RPC Trust Boundary
- **Affected Files & Spec Lines:** `frontend/src/lib/profiles-server.ts:35–38`, `supabase/migrations/003_harden_auth.sql`, `005_ensure_profile_auto.sql`; Spec lines 22, 105, 115–116.
- **Problem:** Authenticated callers invoke `supabase.rpc("ensure_user_profile", { user_email, company_domain })` with user-supplied parameters. Unless Postgres ignores or overrides those parameters server-side, a newly registered external user calling PostgREST directly with a spoofed `company_domain` could self-assign `role = 'internal'`.
- **Required Action:** Inspect `ensure_user_profile` in `003`/`005` and live production; remove caller-supplied `user_email` and `company_domain` arguments (derive verified email strictly from `auth.users` via `auth.uid()` and read company domain from server-controlled Postgres config or an `auth.users` trigger), and document the exact server-side invariant.

#### B5. Eliminate Fail-Open Schema Fallbacks & Fix `/api/chat` Cross-Project Bulk Mutation Bug
- **Affected Files & Spec Lines:** `frontend/src/app/api/chat/route.ts:46–169`, `frontend/src/lib/chatbot/compactColumns.ts:20–49`, `frontend/src/lib/tasks/db-mapper.ts:105–106`, `frontend/src/lib/tasks/visibility.ts:16–20`; Spec lines 26, 46–49, 124–127, 130–131.
- **Problem:**
  1. `CLIENT_COMPACT_TASK_SELECT_BASE` and `CLIENT_TASK_SELECT_BASE` omit `visibility_scope`. On fallback, `/api/chat` skips `.eq("visibility_scope", "internal_client")` and `isClientVisibleTask(undefined)` returns `true` (fail-open), exposing and mutating internal-only tasks.
  2. In `/api/chat` `completeTask`, `projectId` is optional; omitting it runs `UPDATE public.tasks ... WHERE task_number = taskId` across **all** accessible projects (because `task_number` is per-project `1..M`), and running the `UPDATE` inside `selectWithColumnFallback()` can re-execute the mutation on column error.
- **Required Action:** Keep `visibility_scope` mandatory in all client select sets (fail closed if absent); require `projectId` (or task UUID) for `/api/chat` `completeTask`; never wrap write mutations inside `selectWithColumnFallback()`.

#### B6. Reconcile Manual Migration Drift Contradiction & Close Live Production Security Gap
- **Affected Files & Spec Lines:** `docs/MIGRATION_DEPENDENCY_MATRIX.md:10–19`, `supabase/fixes/apply_missing_prod_migrations.sql`; Spec lines 16, 26, 33, 40, 130–131, 170–172.
- **Problem:** Goals #1–#4 and #6 promise strict RLS, audited admin actions, and schema fallbacks that never drop security checks, directly contradicting Non-Goal #4 (accepting permanent manual migration lag while prod lacked `003`/`004`/`060`/`062`, silently disabling RLS and audit logging).
- **Required Action:** Apply pending security/audit migrations (`003`/`004`/`053`, `060`, `062`, `063`, `064`) in production, add a lightweight pre-deploy/CI schema-floor check for security migrations (without building an over-engineered runtime monitoring framework), and restrict runtime fallbacks strictly to additive UI features.

---

### 🟡 Majors (Architectural, Operational, Correctness & Structural Improvements)

#### M1. Fix `listProjectChanges` Silent Data-Loss Cursor Bug, Unbounded MCP Scans & Unawaited `last_used_at`
- **Affected Files & Spec Lines:** `frontend/src/lib/integrations/readService.ts:95–108,217–222,296–344`, `frontend/src/lib/integrations/auth.ts:167–173`; Spec lines 65–67, 128–129, 188.
- **Problem:** `listProjectChanges` orders `updated_at DESC` with `.limit(limit)` and advances `next_cursor` to the newest timestamp—permanently dropping older changed tasks whenever > `limit` tasks change since `since` (and re-emitting boundary rows via `.gte`). `assertAccessibleProject()` fetches all rows of `projects` to validate one ID; `getTaskDetails`/`listProjectChanges` fetch `SELECT *` for full projects solely to compute WBS numbers; `last_used_at` uses an unawaited promise that Vercel serverless can drop on response flush.
- **Required Action:** Switch `listProjectChanges` to ascending `(updated_at, id)` keyset pagination, query single projects by ID in `assertAccessibleProject()`, project only `(id, parent_task_id, task_number)` for WBS calculation (avoiding premature materialized `wbs_number` complexity), and await or schedule `last_used_at` via Next.js `after()`.

#### M2. Centralize `/admin/*` and `/internal/*` Route Gating via Server `layout.tsx` Guards
- **Affected Files & Spec Lines:** `frontend/src/app/admin/`, `frontend/src/app/internal/`; Spec lines 119–122, 141–145, 173–175.
- **Problem:** Alternative B creates a false dichotomy between Edge Middleware and error-prone per-page checks while misattributing `middleware.ts`'s `/login` redirect comment.
- **Required Action:** Add `frontend/src/app/admin/layout.tsx` (`requireAdminAccess()`) and `frontend/src/app/internal/layout.tsx` (`requireInternalAccess()`) as subtree guards—avoiding unnecessary `auth.users.raw_app_meta_data` role-duplication—and update Alternative B accurately.

#### M3. Consolidate Admin User-Access Bans, Retire Temporary Delete Endpoint & Clean Up Misplaced/Duplicated Helpers
- **Affected Files & Spec Lines:** `frontend/src/lib/admin/user-access.ts`, `frontend/src/app/admin/actions.ts`, `frontend/src/app/api/admin/delete-user/route.ts`, `frontend/src/lib/admin/delete-auth-user.ts`, `frontend/src/lib/admin/audit.ts`, `frontend/src/lib/profiles-server.ts`, `frontend/src/lib/roles.ts`, `supabase/migrations/059`/`064`; Spec lines 60, 122–123, 181–182.
- **Problem:** Dual SQL `UPDATE auth.users` + Auth Admin API ban implementations; redundant `TEMPORARY` `POST /api/admin/delete-user` route; `createServiceRoleClient()` misplaced inside `lib/admin/delete-auth-user.ts` (inverted import from `/api/mcp`); duplicated missing-RPC sniffers (`audit.ts` vs `user-access.ts`); duplicated `COMPANY_DOMAIN` default (`"yourcompany.com"`); 4 `@deprecated` wrappers in `profiles-server.ts`; unchecked Auth rollback in `updateUserEmailAction`, TOCTOU last-admin race in `loadAdminTarget`, silent audit skips in `recordAdminAuditLog`, and unbounded `listDeniedUserIds` pagination.
- **Required Action:** Consolidate user bans onto Supabase Auth Admin API + `recordAdminAuditLog` (or document/fail-closed when audit logging is unavailable for destructive deletes), retire `POST /api/admin/delete-user`, move `createServiceRoleClient()` to `frontend/src/lib/supabase/serviceRole.ts`, centralize `isMissingFunctionError` and `COMPANY_DOMAIN`, bound pagination, check rollback errors in `updateUserEmailAction`, and delete deprecated wrappers.

#### M4. Add Rate Limiting, Quotas & Cost Caps for `/api/chat` and `/api/mcp`
- **Affected Files & Spec Lines:** `frontend/src/app/api/chat/route.ts`, `frontend/src/app/api/mcp/route.ts`; Spec lines 17, 94–99, 185–189.
- **Problem:** Neither endpoint has per-user/per-token rate limiting, request quotas, or OpenAI spend caps; external clients can trigger unbounded `OPENAI_API_KEY` calls on `/api/chat`.
- **Required Action:** Define and enforce sliding-window rate limits and daily OpenAI budget caps at the API boundary and document limits in Non-Functional Requirements.

#### M5. Remove Speculative YAGNI `client_type` / `write` Scope Polymorphism (or Document Exact Enforcement)
- **Affected Files & Spec Lines:** `supabase/migrations/063_integration_tokens_and_mcp.sql`, `frontend/src/lib/integrations/auth.ts`, `readService.ts`; Spec lines 25, 32, 65–68, 128–129.
- **Problem:** Speculative `client_type` values (`second_brain`, `api`) and unused `'write'` scope were shipped in Phase 1 without consumers, directly causing the `mcp_enabled` bypass in B1.
- **Required Action:** Remove unused `client_type` branching in Phase 1 and gate any future write scopes behind Phase 2 design review.

#### M6. Expand `Alternatives Considered` and Apply YAGNI Guardrails to Remediation Options
- **Affected Spec Lines:** Lines 31–40, 133–158.
- **Problem:** Missing trade-off analysis for client SQL view/RPC vs. table split, Next.js `layout.tsx` guards, deploy-time schema-floor gate, and UUID-keyed `project_users` (`user_id` auto-claimed in `ensure_user_profile()`). Also notes YAGNI guardrails against over-engineering (`task_internal_details` split, `raw_app_meta_data` role duplication, custom runtime schema-contract framework, Phase-1 PL/pgSQL MCP rewrite, and materialized `wbs_number`).
- **Required Action:** Document these alternatives cleanly with calibrated pros/cons and select the minimal structural fixes.

#### M7. Resolve Spec Self-Containment & Terminology Gaps (Comprehension Findings)
- **Affected Spec Lines:** Lines 21–26, 31, 38, 47–48, 59, 116–131, 187.
- **Problem:** Undefined client field lists (`CLIENT_WRITABLE_FIELDS`, `CLIENT_TASK_SELECT_COLUMN_SETS`, `CLIENT_COMPACT_TASK_SELECT_COLUMN_SETS`, `CE Comments`), unexplained `/api/chat` mutation commands (`completeTask`), unexplained `project_users.role` (informational only, unused by RLS), undefined `can_access_project()` / `visibility_scope` defaults, unexplained migration numbers (`005`, `059`, "permissive earlier policies"), and 6 capabilities vs. 7 probes count mismatch.
- **Required Action:** Define all referenced allowlists, RPCs, capability flags (noting `projectLifecycle` runs 2 probes), and migration summaries inline or in an appendix so a fresh engineer can read the spec standalone.

#### M8. Calibrate Overclaimed Spec Statements & Fix Contradictory Phrasing (Style Findings)
- **Affected Spec Lines:** Lines 40, 122, 144–145, 149, 165, 171, 177, 188–189.
- **Problem:** Primary service-role admin operations misdescribed as "fallbacks" (line 122); contradictory *"breaking schema changes must be additive and backward-compatible"* (line 188); uncalibrated *"Current mitigation"* claims in Risks #1, #3, #5; hyperbole and inverted *"client-field leakage"* in Alternative C (line 149); non-question bullet 4 in Open Questions (line 40); uncalibrated linear scaling/timeout claim (line 189).
- **Required Action:** Calibrate every claim strictly against verified code evidence and fix contradictory wording.

#### M9. Fix Document Structure & Heading Hierarchy (Structural Findings)
- **Affected Spec Lines:** Lines 35–40, 159–193.
- **Problem:** `### Additional Resources` (line 193) is nested under `## Non-Functional Requirements` as H3; `## Open Questions` (lines 35–40) precedes CUJs and Architecture while forward-referencing undefined symbols; `### Performance, Operational & Rollback Constraints` (lines 184–189) breaks sibling formatting symmetry and omits mitigations.
- **Required Action:** Promote `## Additional Resources` to H2, relocate `## Open Questions` after `## Non-Functional Requirements`, and align `### Performance, Operational & Rollback Constraints` to the structured `Constraint / Mitigation` schema.

---

### 🟢 Nits (Polish, Altitude & Maintainability)

1. **N1 (Altitude & Readability):** Move inline symbol/column inventories out of CUJs into an appendix (`ZO-7`), break the 75-word run-on sentence in CUJ 1 (`SY-13`), remove verbatim duplication between Open Questions and Risks #1–#2 (`SY-17`), and tighten minor filler phrasing (`SY-11`, `SY-12`, `SY-14`, `SY-15`, `SY-16`).
2. **N2 (Markdown Formatting Symmetry):** Add a sibling H3 before the ASCII diagram under `## Technical Plan` (`ST-4`), standardize list markers (`ST-5`), bold-colon placement (`ST-6`), sub-bullet/path citations (`ST-7`), and convert `Additional Resources` into synchronized relative Markdown links (`ST-8`).
3. **N3 (Minor Code & Doc Accuracy):** Note migration `060` (not `062`) introduced `guard_external_task_update()` (`SY-10`); clarify `updateUserRoleAction` delegates last-admin enforcement to RPC and note server routes do not share browser `schemaCapabilities` caching (`DC-10`); fix `profiles-server.ts:129` JSDoc (`/dashboard` → `/client`) and fail fast if `NEXT_PUBLIC_COMPANY_EMAIL_DOMAIN` is unset in production (`DC-10`, `ZO-4`).
4. **N4 (Acronyms & Labels):** Define `SB`, `CE`, `SR`, `Phase 1`/`Phase 2`, `albelxghvdxwooskyzfe`, `INT_SB_Workspace`, `/today`, `sanitizeTaskForExternal`, and `WBS display_number` on first use (`COMP-9`).
5. **N5 (UUID-Bound `project_users` Improvement):** Consider adding nullable `user_id uuid` to `project_users` auto-claimed inside `ensure_user_profile()` to replace email-string RLS joins over time (`IC-5`).
6. **N6 (MCP WBS Projection):** Replace full-row `SELECT *` in `readService.ts` WBS lookup with minimal `(id, parent_task_id, task_number)` projection (`IC-6`, `ZO-12`).

---

## Traceability Matrix

| Consolidated Item | Severity | Mapped Raw Findings (Stages 5–8) |
| --- | --- | --- |
| **B1** (`/api/mcp` `mcp_enabled` bypass & banned-user tokens) | 🔴 Blocker | `ZO-3`, `IC-3`, `COMP-4`, `COMP-5`, `DC-1`, `DC-2`, `SY-1`, `ZO-11` |
| **B2** (Cross-tenant/table RLS leaks & PostgREST boundary audit) | 🔴 Blocker | `COMP-1`, `DC-5`, `ZO-8` |
| **B3** (Database-enforced `public.tasks` read/write isolation & `payloadToRow`) | 🔴 Blocker | `ZO-1`, `IC-1`, `DC-3` (#4), `DC-5` (#4), `SY-2`, `ZO-9` (#2) |
| **B4** (`ensure_user_profile` caller-controlled RPC parameters) | 🔴 Blocker | `COMP-5`, `DC-4` |
| **B5** (Fail-open schema fallbacks & `/api/chat` cross-project mutation) | 🔴 Blocker | `IC-2`, `COMP-3`, `DC-3` (#1–#3), `ZO-10` |
| **B6** (Manual migration drift contradiction & live prod security gap) | 🔴 Blocker | `ZO-2`, `IC-2`, `COMP-6`, `DC-5` (#5), `ZO-9` (#1) |
| **M1** (`listProjectChanges` cursor bug, unbounded scans & `last_used_at`) | 🟡 Major | `ZO-6`, `IC-6`, `DC-7` |
| **M2** (Centralized `layout.tsx` subtree route guards) | 🟡 Major | `ZO-4`, `IC-4`, `DC-6`, `SY-3`, `ZO-12` |
| **M3** (Admin ban consolidation, temp route retirement & helper cleanup) | 🟡 Major | `ZO-5`, `ZO-6`, `COMP-7`, `DC-9`, `ZO-11` |
| **M4** (Rate limiting, quotas & cost caps on `/api/chat` & `/api/mcp`) | 🟡 Major | `DC-8` |
| **M5** (Speculative YAGNI `client_type` / `write` scope cleanup) | 🟡 Major | `ZO-3`, `DC-1` |
| **M6** (`Alternatives Considered` gaps & YAGNI guardrails) | 🟡 Major | `ZO-1`, `DC-6`, `ZO-12` |
| **M7** (Spec self-containment & terminology gaps) | 🟡 Major | `COMP-2`, `COMP-3`, `COMP-5`, `COMP-6`, `COMP-8` |
| **M8** (Calibrated claims & contradiction fixes) | 🟡 Major | `SY-1`–`SY-9` |
| **M9** (Document structure & heading hierarchy) | 🟡 Major | `ST-1`, `ST-2`, `ST-3` |
| **N1–N6** (Polish, altitude, formatting & minor fixes) | 🟢 Nit | `ZO-7`, `IC-5`, `IC-6`, `COMP-9`, `DC-10`, `ST-4`–`ST-8`, `SY-10`–`SY-17` |
