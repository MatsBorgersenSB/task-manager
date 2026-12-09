# Goldfish Annotated Review Report

Status: resolved

**Target:** `C:\Users\aar20\Task_manager\docs\egm-review-auth\as_built_auth_isolation_spec.md` (`Lines 1-220`)

## Prioritized Findings & AI Suggestions

### [B1: Close `/api/mcp` `mcp_enabled` Bypass & Revoke/Block Tokens for Banned Users] [`Zoom Out`, `Inventive Catalyst`, `Comprehension`, `Design Critic`, `Style`] - Severity: Blocker
*   **Affected Scope:** [Lines 25-26](docs/egm-review-auth/as_built_auth_isolation_spec.md#L25-L26) (`## Goals`), [Lines 63-68](docs/egm-review-auth/as_built_auth_isolation_spec.md#L63-L68) (`### CUJ 4`), [Lines 128-129](docs/egm-review-auth/as_built_auth_isolation_spec.md#L128-L129) (`### Component & Responsibility Mapping`), [Lines 175-177](docs/egm-review-auth/as_built_auth_isolation_spec.md#L175-L177) (`### Security & Privacy Risks`)
*   **Discrepancy Description:** `isProjectEligibleForPrincipal()` (`frontend/src/lib/integrations/readService.ts:61-69`) checks `row.mcp_enabled === true` only when `principal.clientType === "claude_mcp"`, returning `true` for `'second_brain'` and `'api'` tokens (exposing client-shared projects with `mcp_enabled = false`) and failing open on internal projects when `mcp_enabled` is absent (`!row.is_shared`). Banning a user via `admin_set_user_access` (`064`) or `setAuthUserDenied` does not revoke `public.integration_tokens`, and `authenticateIntegrationToken()` does not check `auth.users` ban state.
*   **Rationale:** The spec claims `/api/mcp` fails closed on `mcp_enabled = true` and enforces internal-user authorization, masking two active authorization bypasses on a service-role endpoint.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Verified directly in `frontend/src/lib/integrations/readService.ts:61-69`, `frontend/src/lib/integrations/auth.ts`, `frontend/src/lib/admin/user-access.ts`, and `supabase/migrations/064_audit_user_access.sql`. The as-built spec must accurately document the current bypass and ban-persistence defects alongside the target fail-closed contract.
*   ***Proposed Edit:***
    *   Location: Lines 25, 67, 129, and 175-177 (`Goals`, `CUJ 4`, `Component #4`, `Security Risk #5`)
    *   Change: Update Goal #5 to state the target fail-closed requirement (`mcp_enabled = true` for all token types and immediate block/revocation on user ban); update Component #4 (`line 129`) to document the actual as-built `client_type === "claude_mcp"` branch and missing-column `!row.is_shared` fallback; expand Risk #5 (`lines 175-177`) to explicitly list (a) the `second_brain`/`api` `mcp_enabled` bypass, (b) the missing-column fail-open fallback on internal projects, and (c) banned users retaining valid `integration_tokens`, plus the required code/SQL remediation (unconditional `mcp_enabled === true` with fail-closed `false` fallback, token revocation in `admin_set_user_access`/`setAuthUserDenied`, and ban check in `authenticateIntegrationToken`).

### [B2: Fix Cross-Tenant & Cross-Table RLS Leaks (`profiles`, `task_dependencies`, `can_access_project`) and Audit All PostgREST Tables] [`Comprehension`, `Design Critic`, `Zoom Out`] - Severity: Blocker
*   **Affected Scope:** [Lines 18](docs/egm-review-auth/as_built_auth_isolation_spec.md#L18) (`## The Problem`), [Lines 83-84, 95](docs/egm-review-auth/as_built_auth_isolation_spec.md#L83-L95) (`## Technical Plan`), [Lines 106-108, 120](docs/egm-review-auth/as_built_auth_isolation_spec.md#L106-L120) (`### Component & Responsibility Mapping`), [Lines 162-182](docs/egm-review-auth/as_built_auth_isolation_spec.md#L162-L182) (`### Security & Privacy Risks`)
*   **Discrepancy Description:** `"Read profiles for visible comments"` (`045_fix_profiles_rls_recursion.sql:39-54`) lets any authenticated user read `public.profiles` for authors of any `comments.type = 'client'` row across unrelated customer projects; `"Scoped users read task dependencies"` (`060:205-208`) exposes internal-only task IDs in `task_dependencies`; `can_access_project()` (`060:73-90`) omits `pr.deleted_at IS NULL` and fails open when `project_users` is absent; adjacent PostgREST tables (`comments`, `areas`, `activity_logs`, `project_activity`, `user_notifications`, `conversations`, `messages`, `project_buckets`, `project_board_labels`) and routes (`/api/access/session`, `/share/project/[id]`) appear in the diagram/inventory without a documented isolation audit.
*   **Rationale:** The spec asserts project-scoped external isolation while leaving documented cross-tenant RLS leaks and unaudited PostgREST surfaces out of the architecture and risk inventory.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Verified directly in `supabase/migrations/045_fix_profiles_rls_recursion.sql:39-54` and `supabase/migrations/060_harden_tasks_and_dependencies_rls.sql:73-90,205-208`. Adding a Trust Boundary Inventory table and a dedicated High-Risk entry captures the true as-built posture and concrete SQL remediation targets.
*   ***Proposed Edit:***
    *   Location: After `### Component & Responsibility Mapping` (line 132) and under `### Security & Privacy Risks` (after line 168)
    *   Change: Insert a `### Trust Boundary Inventory (External-Reachable Surfaces)` table listing every PostgREST table (`profiles`, `projects`, `project_users`, `tasks`, `task_dependencies`, `comments`, `areas`, `activity_logs`, `project_activity`, `user_notifications`, `conversations`, `messages`, `project_buckets`, `project_board_labels`, `project_templates`, `invites`, `audit_logs`, `integration_tokens`) and API/page surface (`/client`, `/share/project/[id]`, `/api/chat`, `/api/access/session`, `/api/admin/delete-user`, `/api/mcp`) with its current enforcement mechanism and audit status (`Audited` / `Defect Found` / `Needs Audit`). Add a High-Risk entry under `### Security & Privacy Risks` documenting the `045` `profiles` cross-tenant leak, `060` `task_dependencies` leak, and `can_access_project()` soft-delete/fail-open bugs plus the required hardening migration.

### [B3: Establish a Single Database-Enforced External Column Boundary on `public.tasks` & Fix `payloadToRow` / `rowToTask` Gaps] [`Zoom Out`, `Inventive Catalyst`, `Design Critic`, `Style`] - Severity: Blocker
*   **Affected Scope:** [Lines 23, 37-38, 47-48](docs/egm-review-auth/as_built_auth_isolation_spec.md#L23-L48) (`## Goals`, `## Open Questions`, `### CUJ 1`), [Lines 124-127, 148-152](docs/egm-review-auth/as_built_auth_isolation_spec.md#L124-L152) (`### Component & Responsibility Mapping`, `### Alternative C`), [Lines 163-168](docs/egm-review-auth/as_built_auth_isolation_spec.md#L163-L168) (`### Security & Privacy Risks`)
*   **Discrepancy Description:** (1) Direct PostgREST `SELECT` exposes SB-internal columns on `internal_client` rows. (2) `guard_external_task_update()` (`060`/`062`) is a partial `BEFORE UPDATE` denylist missing `BEFORE INSERT` and 15+ columns (`sb_priority`, `priority`, `registration_date`, `is_milestone`, `is_critical`, `template_notes`, `bucket_id`, `board_label_ids`, `parent_task_id`, `links`, `task_number`, `created_by`, `acknowledged_by`, `acknowledged_at`, `source_template_task_id`). (3) `payloadToRow(payload, "client")` (`db-mapper.ts:230-250`) unconditionally copies `intervention_hours`, `parent_task_id`, `project_id`, `bucket_id`, and `board_label_ids`, and `rowToTask` retains `template_notes` in client mode—contradicting lines 47-48 and 125. (4) Open Question #1 proposes Postgres column-level `REVOKE`/`GRANT`, which cannot separate `internal` from `external` users under Supabase's single shared `authenticated` role.
*   **Rationale:** The spec contains factual inaccuracies about `payloadToRow`/`rowToTask` and proposes a technically invalid Postgres `REVOKE`/`GRANT` mechanism.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Directly confirmed in `frontend/src/lib/tasks/db-mapper.ts:176,196-201,230-250` and `supabase/migrations/062_task_execution_rank.sql`. Replacing the invalid `REVOKE`/`GRANT` option with the Realtime-dependent choice (`SECURITY DEFINER` RPCs vs. client SQL view + `BEFORE INSERT OR UPDATE` JSONB allowlist trigger) and recording the actual `payloadToRow`/`rowToTask` and trigger gaps makes the spec accurate and actionable.
*   ***Proposed Edit:***
    *   Location: Lines 37-38 (relocated `## Open Questions`), Lines 47-48 (`CUJ 1`), Lines 125-127 (`Component #3`), Lines 148-152 (`Alternative C`), Lines 163-168 (`Risks #1-#2`)
    *   Change: Remove the impossible column-level `REVOKE`/`GRANT` option from Open Question #1 and reframe it around whether `/client` requires Supabase Realtime on `public.tasks` (if no: keep `public.tasks` RLS internal-only and expose `/client` via 2-3 narrow `SECURITY DEFINER` RPCs; if yes: expose a restricted client view + `BEFORE INSERT OR UPDATE` JSONB allowlist trigger). Update CUJ 1, Component #3, and Risk #2 to document the verified `payloadToRow` (`intervention_hours`, `parent_task_id`, `project_id`, `bucket_id`, `board_label_ids`), `rowToTask` (`template_notes`), and full 15-column + `BEFORE INSERT` gaps in `guard_external_task_update()`.

### [B4: Audit & Harden `ensure_user_profile(user_email, company_domain)` RPC Trust Boundary] [`Comprehension`, `Design Critic`] - Severity: Blocker
*   **Affected Scope:** [Lines 21-22](docs/egm-review-auth/as_built_auth_isolation_spec.md#L21-L22) (`## Goals`), [Lines 105, 115-116](docs/egm-review-auth/as_built_auth_isolation_spec.md#L105-L116) (`## Technical Plan`, `### Component & Responsibility Mapping`)
*   **Discrepancy Description:** Authenticated callers invoke `supabase.rpc("ensure_user_profile", { user_email, company_domain })` with caller-supplied arguments. Inspection of `supabase/migrations/003_harden_auth.sql:113-188` and `005_ensure_profile_auto.sql:12-94` confirms that while `005` ignores `user_email` (deriving email from `auth.users`), `company_domain` remains caller-supplied and trusted in both `003` and `005`, allowing any newly signed-up external user calling PostgREST directly with `{"company_domain": "<their-domain>"}` to self-assign `role = 'internal'`.
*   **Rationale:** Directly defeats Goal #1 (`Strict Role Separation`) at the root of identity bootstrap and was completely omitted from the spec's risk inventory.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Directly verified by reading `supabase/migrations/003_harden_auth.sql` and `005_ensure_profile_auto.sql` during resolution intake. This is a confirmed privilege-escalation bug that must be documented accurately in Component #1 and `### Security & Privacy Risks`.
*   ***Proposed Edit:***
    *   Location: Lines 115-116 (`Component #1`) and `### Security & Privacy Risks` (new Risk #1 / Critical Risk)
    *   Change: Clarify in Component #1 that `005_ensure_profile_auto.sql` derives email from `auth.users` (ignoring legacy `user_email`) but still accepts caller-supplied `company_domain` from `authenticated` callers. Add a Critical Risk entry under `### Security & Privacy Risks` describing the self-escalation vector (`POST /rest/v1/rpc/ensure_user_profile` with spoofed `company_domain`) and required remediation (remove caller-supplied parameters and read the company domain from server-controlled Postgres configuration or an `auth.users` signup trigger).

### [B5: Eliminate Fail-Open Schema Fallbacks & Fix `/api/chat` Cross-Project Bulk Mutation Bug] [`Inventive Catalyst`, `Comprehension`, `Design Critic`, `Zoom Out`] - Severity: Blocker
*   **Affected Scope:** [Lines 26, 46-49](docs/egm-review-auth/as_built_auth_isolation_spec.md#L26-L49) (`## Goals`, `### CUJ 1`), [Lines 124-127, 130-131](docs/egm-review-auth/as_built_auth_isolation_spec.md#L124-L131) (`### Component & Responsibility Mapping`)
*   **Discrepancy Description:** (1) `CLIENT_COMPACT_TASK_SELECT_BASE` (`compactColumns.ts:27-28`) and `CLIENT_TASK_SELECT_BASE` (`db-mapper.ts:105-106`) omit `visibility_scope`; on fallback, `/api/chat` omits `.eq("visibility_scope", "internal_client")` and `isClientVisibleTask(undefined)` returns `true` (fail-open), leaking and permitting mutation of internal-only tasks. (2) In `/api/chat` `completeTask`, `projectId` is optional, causing `UPDATE public.tasks ... WHERE task_number = taskId` to mutate matching task numbers across **all** accessible projects, and wrapping the `UPDATE` inside `selectWithColumnFallback()` can re-execute the write on column errors.
*   **Rationale:** Directly violates Goal #6 (*"without silently dropping security checks"*) and introduces an active cross-project data corruption and isolation bug in `/api/chat`.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Directly verified in `frontend/src/lib/chatbot/compactColumns.ts:27-28`, `frontend/src/lib/tasks/db-mapper.ts:105-106`, and `frontend/src/app/api/chat/route.ts`. The spec must accurately document these fail-open and cross-project mutation defects and their required fail-closed fixes.
*   ***Proposed Edit:***
    *   Location: Lines 26 (`Goal #6`), 125-126 (`Component #3`), 130-131 (`Component #5`), and `### Security & Privacy Risks`
    *   Change: Qualify Goal #6 to restrict schema fallbacks strictly to non-security additive UI features; document in Component #3/#5 and a new High Risk entry that `CLIENT_*_SELECT_BASE` currently drops `visibility_scope` (failing open because `isClientVisibleTask(undefined) === true`) and that `/api/chat` `completeTask` currently executes cross-project updates when `projectId` is omitted and wraps writes in `selectWithColumnFallback()`, specifying the required fail-closed fixes (mandatory `visibility_scope`, required `projectId` or task UUID, and no write retries inside select fallback helpers).

### [B6: Reconcile Manual Migration Drift Contradiction & Close Live Production Security Gap] [`Zoom Out`, `Inventive Catalyst`, `Comprehension`, `Design Critic`] - Severity: Blocker
*   **Affected Scope:** [Lines 16, 26, 33, 40](docs/egm-review-auth/as_built_auth_isolation_spec.md#L16-L40) (`## The Problem`, `## Goals`, `## Non-Goals`, `## Open Questions`), [Lines 130-131, 170-172](docs/egm-review-auth/as_built_auth_isolation_spec.md#L130-L172) (`### Component #5`, `### Security & Privacy Risks`)
*   **Discrepancy Description:** Goals #1-#4 and #6 commit to strict RLS, audited admin operations, and fallbacks that never drop security checks, directly contradicting Non-Goal #4 (permanently accepting unverified manual migration lag while the 2026-11-27 production audit showed `003`/`004`/`060`/`062` unapplied).
*   **Rationale:** Security controls committed in SQL files provide zero protection in production if deploys proceed without verifying that required security migrations are present.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** The internal contradiction between Goals #1-#4/#6 and Non-Goal #4 is directly visible in the spec text (lines 21-26 vs. line 33 & line 40). Reconciling Non-Goal #4 to retain manual SQL execution while requiring a lightweight pre-deploy/CI schema-floor check for security migrations resolves the contradiction without introducing automated migration execution.
*   ***Proposed Edit:***
    *   Location: Line 33 (`## Non-Goals`), Line 40 (relocated `## Open Questions`), and Lines 170-172 (`Risk #3`)
    *   Change: Narrow Non-Goal #4 to *"Automated CI/CD execution of DDL statements against production Supabase (migrations remain manually applied, though a read-only pre-deploy/CI schema-floor check for required security migrations is in scope)."* Rewrite Risk #3's mitigation to state plainly that `apply_missing_prod_migrations.sql` and `schemaCapabilities.ts` do **not** enforce security until `003`/`004`/`053`/`060`/`062`/`063`/`064` are applied in production, and convert the 2026-11-27 audit note into an explicit operational verification item in `## Open Questions`.

### [M1: Fix `listProjectChanges` Silent Data-Loss Cursor Bug, Unbounded MCP Scans & Unawaited `last_used_at`] [`Zoom Out`, `Inventive Catalyst`, `Design Critic`] - Severity: Major
*   **Affected Scope:** [Lines 65-67](docs/egm-review-auth/as_built_auth_isolation_spec.md#L65-L67) (`### CUJ 4`), [Lines 128-129](docs/egm-review-auth/as_built_auth_isolation_spec.md#L128-L129) (`### Component #4`), [Line 188](docs/egm-review-auth/as_built_auth_isolation_spec.md#L188) (`### Performance, Operational & Rollback Constraints`)
*   **Discrepancy Description:** `listProjectChanges` (`readService.ts:296-344`) orders by `updated_at DESC` with `.limit(limit)` and sets `next_cursor` to the newest timestamp, silently dropping older changed tasks when > `limit` tasks change since `since` (and duplicating boundary rows via `.gte`). `assertAccessibleProject()` scans the entire `projects` table to validate one ID; `getTaskDetails`/`listProjectChanges` run `SELECT *` on full project task lists to compute WBS numbers; `last_used_at` uses a fire-and-forget unawaited promise that Vercel serverless can drop on response flush.
*   **Rationale:** Spec line 189 inaccurately summarizes MCP performance as simple linear WBS scaling while omitting a silent data-loss pagination defect and serverless reliability gaps.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Verified directly in `frontend/src/lib/integrations/readService.ts` and `frontend/src/lib/integrations/auth.ts`. Documenting the exact defects and their minimal mitigations (ascending `(updated_at, id)` keyset cursor, single-row `assertAccessibleProject` lookup, minimal `(id, parent_task_id, task_number)` WBS projection, and `after()`/awaited `last_used_at`) fixes the spec inaccuracy.
*   ***Proposed Edit:***
    *   Location: Line 129 (`Component #4`) and Line 188-189 (`### Performance, Operational & Rollback Constraints`)
    *   Change: Replace the uncalibrated linear-scaling bullet at line 189 with structured constraints documenting (1) the `listProjectChanges` descending-cursor silent data-loss bug and `.gte` boundary duplication (mitigation: ascending `(updated_at, id)` keyset pagination), (2) full-table `projects` scan in `assertAccessibleProject()` and full-row `SELECT *` WBS calculation (mitigation: single-project lookup + `(id, parent_task_id, task_number)` projection), and (3) unawaited `last_used_at` writes under Vercel serverless lifecycle (mitigation: Next.js `after()` or awaited update).

### [M2: Centralize `/admin/*` and `/internal/*` Route Gating via Server `layout.tsx` Guards] [`Zoom Out`, `Inventive Catalyst`, `Design Critic`, `Style`] - Severity: Major
*   **Affected Scope:** [Lines 119-122](docs/egm-review-auth/as_built_auth_isolation_spec.md#L119-L122) (`### Component #2`), [Lines 141-145](docs/egm-review-auth/as_built_auth_isolation_spec.md#L141-L145) (`### Alternative B`), [Lines 173-175](docs/egm-review-auth/as_built_auth_isolation_spec.md#L173-L175) (`### Security & Privacy Risks` #4)
*   **Discrepancy Description:** Alternative B frames route gating as a false dichotomy between Edge Middleware and per-page checks while misattributing `middleware.ts`'s `/login` redirect-loop comment (which concerns unauthenticated `/login` loops, not role gates). Neither `frontend/src/app/admin/layout.tsx` nor `frontend/src/app/internal/layout.tsx` currently exists to enforce subtree role gates.
*   **Rationale:** Misrepresents the reason Edge Middleware role checks were skipped and overlooks the idiomatic Next.js App Router subtree guard (`layout.tsx`), which eliminates forgotten per-page checks without Edge DB latency or `raw_app_meta_data` role duplication.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Directly verifiable in `frontend/src/middleware.ts` and the absence of `layout.tsx` guards under `frontend/src/app/admin/` and `frontend/src/app/internal/`.
*   ***Proposed Edit:***
    *   Location: Lines 141-145 (`### Alternative B`) and Lines 173-175 (`Risk #4`)
    *   Change: Remove the inaccurate `middleware.ts` redirect-loop attribution in Alternative B (noting accurately that `middleware.ts` only handles session refresh and anonymous redirects, while role queries in Edge Middleware add DB latency per navigation). Update Risk #4's mitigation and add an explicit alternative/recommendation for Server Component subtree guards (`frontend/src/app/admin/layout.tsx` calling `requireAdminAccess()` and `frontend/src/app/internal/layout.tsx` calling `requireInternalAccess()`), retaining leaf checks only as defense in depth.

### [M3: Consolidate Admin User-Access Bans, Retire Temporary Delete Endpoint & Document Helper/Concurrency Caveats] [`Zoom Out`, `Comprehension`, `Design Critic`] - Severity: Major
*   **Affected Scope:** [Line 60](docs/egm-review-auth/as_built_auth_isolation_spec.md#L60) (`### CUJ 3`), [Lines 122-123](docs/egm-review-auth/as_built_auth_isolation_spec.md#L122-L123) (`### Component #2`), [Lines 181-182](docs/egm-review-auth/as_built_auth_isolation_spec.md#L181-L182) (`### Security & Privacy Risks` #7)
*   **Discrepancy Description:** Admin user-access bans currently run across dual implementations (SQL `UPDATE auth.users` in `059`/`064` + Auth Admin API in `user-access.ts`); `POST /api/admin/delete-user` is marked `TEMPORARY`; `createServiceRoleClient()` lives inside `lib/admin/delete-auth-user.ts` (creating an inverted dependency from `/api/mcp`); `updateUserEmailAction` has an unchecked Auth rollback; `loadAdminTarget` has a TOCTOU last-admin race; `recordAdminAuditLog` silently skips when `write_audit_log` is missing; `listDeniedUserIds` paginates `auth.admin.listUsers` unboundedly.
*   **Rationale:** The spec presents admin mutations and audit logging as clean and uniform, hiding operational fragility and architectural coupling.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Verified across `frontend/src/app/admin/actions.ts`, `frontend/src/lib/admin/user-access.ts`, `frontend/src/lib/admin/audit.ts`, `frontend/src/lib/admin/delete-auth-user.ts`, and `frontend/src/app/api/admin/delete-user/route.ts`.
*   ***Proposed Edit:***
    *   Location: Lines 122-123 (`Component #2`) and Lines 181-182 (`Risk #7`)
    *   Change: Clarify in Component #2 that user deletion and Auth email updates use `createServiceRoleClient()` directly (not as a fallback), while pre-059 access bans fall back to the Auth Admin API and `recordAdminAuditLog` skips logging when `write_audit_log` is absent. Expand Risk #7 to record the dual SQL/Auth-API ban paths, unchecked rollback in `updateUserEmailAction`, TOCTOU last-admin race in `loadAdminTarget`, unbounded `listDeniedUserIds` pagination, misplaced `createServiceRoleClient()` in `lib/admin/delete-auth-user.ts`, and the target consolidation/retirement steps.

### [M4: Add Rate Limiting, Quotas & Cost Caps for `/api/chat` and `/api/mcp`] [`Design Critic`] - Severity: Major
*   **Affected Scope:** [Line 17](docs/egm-review-auth/as_built_auth_isolation_spec.md#L17) (`## The Problem`), [Lines 94-99](docs/egm-review-auth/as_built_auth_isolation_spec.md#L94-L99) (`## Technical Plan`), [Lines 184-189](docs/egm-review-auth/as_built_auth_isolation_spec.md#L184-L189) (`### Performance, Operational & Rollback Constraints`)
*   **Discrepancy Description:** Neither `/api/chat` nor `/api/mcp` enforces per-user/per-token rate limiting, request quotas, or OpenAI spend caps; any external client can trigger unbounded `OPENAI_API_KEY` usage via `/api/chat`.
*   **Rationale:** Abuse and cost-exhaustion risks on authenticated external APIs belong in Non-Functional Requirements.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Verified directly in `frontend/src/app/api/chat/route.ts` and `frontend/src/app/api/mcp/route.ts` (neither implements rate limiting or spend quotas).
*   ***Proposed Edit:***
    *   Location: Under `### Performance, Operational & Rollback Constraints` (lines 184-189)
    *   Change: Add a structured constraint entry **`API Rate Limits & AI Spend Controls`** stating that `/api/chat` and `/api/mcp` currently have no per-user/per-token rate limiting or OpenAI spend caps, and specifying the target mitigation (sliding-window rate limits per user/token and daily OpenAI budget caps at the API route boundary).

### [M5: Remove Speculative YAGNI `client_type` / `write` Scope Polymorphism (or Document Exact Enforcement)] [`Zoom Out`, `Design Critic`] - Severity: Major
*   **Affected Scope:** [Lines 25, 32, 65-68, 128-129](docs/egm-review-auth/as_built_auth_isolation_spec.md#L25-L129) (`## Goals`, `## Non-Goals`, `### CUJ 4`, `### Component #4`)
*   **Discrepancy Description:** Migration `063` and `auth.ts`/`readService.ts` shipped speculative `client_type` values (`second_brain`, `api`) and an unused `'write'` scope without Phase 1 consumers, directly causing the `mcp_enabled` bypass in B1.
*   **Rationale:** Speculative polymorphism in an authorization layer created an immediate security bug while contradicting Non-Goal #3 (read-only Phase 1).
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Directly verified in `supabase/migrations/063_integration_tokens_and_mcp.sql` and `frontend/src/lib/integrations/readService.ts:61-69`.
*   ***Proposed Edit:***
    *   Location: Line 32 (`## Non-Goals`) and Line 129 (`Component #4`)
    *   Change: Note explicitly in Component #4 that `063` defines unused `client_type` values (`second_brain`, `api`) and a `'write'` scope enum beyond Phase 1, and specify under Non-Goal #3 / Component #4 that Phase 1 `/api/mcp` must remove `client_type`-dependent eligibility branching and enforce read-only + `mcp_enabled = true` uniformly until a dedicated Phase 2 design review.

### [M6: Expand `Alternatives Considered` and Apply YAGNI Guardrails to Remediation Options] [`Zoom Out`, `Design Critic`] - Severity: Major
*   **Affected Scope:** [Lines 133-158](docs/egm-review-auth/as_built_auth_isolation_spec.md#L133-L158) (`## Alternatives Considered`)
*   **Discrepancy Description:** Alternative C conflates two materially different designs (`task_internal_details` table split vs. restricted client SQL view/RPC); `## Alternatives Considered` omits Next.js `layout.tsx` subtree guards, a deploy-time schema-floor gate, and UUID-keyed `project_users`; and lacks explicit YAGNI guardrails against over-engineering (`task_internal_details` table split, `raw_app_meta_data` role duplication, custom runtime schema-contract frameworks, Phase-1 PL/pgSQL MCP rewrite, and materialized `wbs_number`).
*   **Rationale:** Reviewers need separated trade-offs and explicit simplicity guardrails so remediation picks the minimal structural fix instead of high-churn rewrites.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Directly observable in `as_built_auth_isolation_spec.md:148-152` (Alternative C merges table split and client SQL view into one bullet with only the table-split cons listed).
*   ***Proposed Edit:***
    *   Location: Lines 133-158 (`## Alternatives Considered`)
    *   Change: Split Alternative C into **Alternative C1: Separate `task_internal_details` Table** (rejected/deferred due to schema backfill and join churn) and **Alternative C2: Restricted Client SQL View / `SECURITY DEFINER` RPCs + JSONB Allowlist Trigger** (recommended minimal DB-enforced column boundary). Add **Alternative E: Next.js Server `layout.tsx` Subtree Guards & Pre-Deploy Schema-Floor Check** and a brief **YAGNI Guardrails** note ruling out `raw_app_meta_data` role duplication, runtime schema-contract frameworks, Phase-1 PL/pgSQL MCP rewrites, and materialized `wbs_number`.

### [M7: Resolve Spec Self-Containment & Terminology Gaps (Comprehension Findings)] [`Comprehension`] - Severity: Major
*   **Affected Scope:** [Lines 21-26, 31, 38, 47-48, 59, 116-131, 187](docs/egm-review-auth/as_built_auth_isolation_spec.md#L21-L187) (throughout)
*   **Discrepancy Description:** Undefined allowlists (`CLIENT_WRITABLE_FIELDS`, `CLIENT_TASK_SELECT_COLUMN_SETS`, `CLIENT_COMPACT_TASK_SELECT_COLUMN_SETS`, `CE Comments`), unexplained `/api/chat` mutation commands (`completeTask`), unexplained `project_users.role` (informational only, unused by RLS), undefined `can_access_project()` / `visibility_scope` defaults, unexplained migration numbers (`005`, `059`, "permissive earlier policies"), and 6 capability flags vs. 7 probes count mismatch (`projectLifecycle` runs 2 probes).
*   **Rationale:** A zero-context engineer cannot audit field isolation or migration posture from the spec alone without chasing 8+ repository files.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Per EGM resolution rules, comprehension gaps are never contested—if a fresh reader could not follow the spec, the spec is missing self-contained definitions. All exact values have been verified in `labels.ts`, `db-mapper.ts`, `compactColumns.ts`, and `schemaCapabilities.ts`.
*   ***Proposed Edit:***
    *   Location: Line 187 (clarify `6` capabilities / `7` probes: `projectLifecycle` checks both `projects.deleted_at` and `project_lifecycle_events`) and new `## Appendix: Allowlists, RPCs & Migration Reference` placed right before `## Additional Resources`
    *   Change: Add a compact, self-contained appendix defining: (1) `CLIENT_WRITABLE_FIELDS` (exact 10 UI keys from `labels.ts:53-64`) and `CE Comments` (`tasks.description`), (2) `CLIENT_TASK_SELECT_COLUMN_SETS` and `CLIENT_COMPACT_TASK_SELECT_COLUMN_SETS` (3 tiers each), (3) `/api/chat` mutation tools (`completeTask`), (4) `project_users.role` (`internal`/`client`, informational only—not checked by RLS) and `can_access_project()` / `visibility_scope` (`'internal_client'` default vs. `'internal'`), and (5) one-line summaries for migrations `003`, `004`, `005`, `014`, `037`, `045`, `053`, `059`, `060`, `062`, `063`, and `064`.

### [M8: Calibrate Overclaimed Spec Statements & Fix Contradictory Phrasing (Style Findings)] [`Style`] - Severity: Major
*   **Affected Scope:** [Lines 40, 122, 144-145, 149, 165, 171, 177, 188-189](docs/egm-review-auth/as_built_auth_isolation_spec.md#L40-L189)
*   **Discrepancy Description:** Primary service-role admin operations misdescribed as "fallbacks" (line 122); contradictory *"breaking schema changes must be additive and backward-compatible"* (line 188); uncalibrated *"Current mitigation"* claims in Risks #1, #3, #5 (lines 165, 171, 177); hyperbole (*"structurally impossible"*) and inverted *"client-field leakage"* (meant *SB-internal-field leakage*) in Alternative C (line 149); non-question statement in Open Questions bullet 4 (line 40); uncalibrated linear scaling/timeout claim (line 189).
*   **Rationale:** Imprecise security claims mislead reviewers into assuming stronger enforcement than actually exists in code.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Every cited phrasing defect is directly observable in `as_built_auth_isolation_spec.md`.
*   ***Proposed Edit:***
    *   Location: Lines 40, 122, 149, 165, 171, 177, 188-189
    *   Change: (1) Rewrite line 122 to separate primary service-role Auth Admin calls (delete/email) from the pre-059 ban fallback; (2) fix line 149 *"client-field leakage"* → *"SB-internal-field leakage"* and replace *"structurally impossible"* with *"blocked at the Postgres RLS layer"*; (3) rewrite line 188 *"breaking schema changes must be additive and backward-compatible"* → *"schema changes must follow expand-and-contract (additive before destructive) rollouts"*; (4) calibrate Risks #1, #3, #5 mitigations honestly (*"None at the database layer; UI/API projection only"*, *"None until catch-up SQL is applied in prod"*, etc.); (5) rewrite Open Questions bullet 4 as a concrete question; (6) replace line 189's uncalibrated timeout claim with actual query behavior from M1.

### [M9: Fix Document Structure & Heading Hierarchy (Structural Findings)] [`Structural`] - Severity: Major
*   **Affected Scope:** [Lines 35-40](docs/egm-review-auth/as_built_auth_isolation_spec.md#L35-L40) (`## Open Questions`), [Lines 159-193](docs/egm-review-auth/as_built_auth_isolation_spec.md#L159-L193) (`## Non-Functional Requirements`, `### Performance, Operational & Rollback Constraints`, `### Additional Resources`)
*   **Discrepancy Description:** `### Additional Resources` (line 193) is nested under `## Non-Functional Requirements` as an H3; `## Open Questions` (lines 35-40) appears before CUJs and Architecture while forward-referencing undefined symbols; `### Performance, Operational & Rollback Constraints` (lines 184-189) uses flat bullets instead of the structured `Failure mode / Current mitigation` pattern of its sibling subsection and omits mitigations.
*   **Rationale:** Broken heading hierarchy and forward-referenced open questions impede linear reading and violate structural symmetry.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Directly verified at lines 35-40 and 184-193 of `as_built_auth_isolation_spec.md`.
*   ***Proposed Edit:***
    *   Location: Lines 35-40, 184-189, and 193
    *   Change: Move `## Open Questions` after `## Non-Functional Requirements` (before the Appendix); promote `### Additional Resources` to `## Additional Resources` (H2); reformat `### Performance, Operational & Rollback Constraints` into numbered items with explicit *Current behavior* and *Mitigation* sub-bullets matching `### Security & Privacy Risks`.

### [N1: Altitude & Readability Polish (CUJ 1 Run-On, Open Questions / Risks Deduplication, Filler Phrasing)] [`Zoom Out`, `Style`] - Severity: Nit
*   **Affected Scope:** [Lines 35-49](docs/egm-review-auth/as_built_auth_isolation_spec.md#L35-L49) (`## Open Questions`, `### CUJ 1`)
*   **Discrepancy Description:** CUJ 1 packs a 75-word semicolon-chained sentence mixing user-visible outcomes with internal function names; Open Questions repeat Risk #1/#2 prose verbatim; minor filler phrasing appears across Goals/Overview.
*   **Rationale:** Tightening CUJs to user/boundary outcomes and referencing the Appendix for exact symbol inventories improves scannability without losing detail.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Low-risk editorial improvement that naturally accompanies M7 and M9.
*   ***Proposed Edit:***
    *   Location: Lines 43-49 (`### CUJ 1`) and relocated `## Open Questions`
    *   Change: Break CUJ 1's `Then` clause into concise sub-bullets grouped by boundary (Routing, App/Chat Projection, Postgres RLS/Trigger) referencing the Appendix for full column lists, and keep `## Open Questions` concise without repeating Risk #1/#2 descriptions verbatim.

### [N2: Markdown Formatting Symmetry & Relative Resource Links] [`Structural`] - Severity: Nit
*   **Affected Scope:** [Lines 70-113](docs/egm-review-auth/as_built_auth_isolation_spec.md#L70-L113) (`## Technical Plan`), [Lines 193-218](docs/egm-review-auth/as_built_auth_isolation_spec.md#L193-L218) (`## Additional Resources`)
*   **Discrepancy Description:** ASCII diagram under `## Technical Plan` lacks a sibling H3 header; list markers, bold-colon placement (`**Given**:` vs `**Pros**:`), and path citations vary slightly; `Additional Resources` lists plain backtick paths rather than relative Markdown links.
*   **Rationale:** Consistent Markdown structure and clickable relative links improve maintainability and navigation.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Clean, deterministic formatting polish with zero semantic churn.
*   ***Proposed Edit:***
    *   Location: Line 70 (`## Technical Plan`), CUJ/Alternative headers, and `## Additional Resources` (lines 193-218)
    *   Change: Add `### System Architecture & Enforcement Boundaries` (H3) above the ASCII diagram; standardize bold-colon formatting (`**Label:**`); convert `## Additional Resources` entries into relative Markdown links (`[`CONSTITUTION.md`](../../CONSTITUTION.md)`, etc.).

### [N3: Minor Accuracy Clarifications (`060` vs. `062` Trigger Origin, `updateUserRoleAction`, Server Caching, `NEXT_PUBLIC_COMPANY_EMAIL_DOMAIN`)] [`Design Critic`, `Zoom Out`, `Style`] - Severity: Nit
*   **Affected Scope:** [Lines 116, 122, 127, 131, 167, 186](docs/egm-review-auth/as_built_auth_isolation_spec.md#L116-L186)
*   **Discrepancy Description:** Migration `060` (not `062`) introduced `guard_external_task_update()` (`062` extended it with `execution_rank`); `updateUserRoleAction` delegates last-admin enforcement to the RPC; server routes do not share browser `schemaCapabilities` caching; `NEXT_PUBLIC_COMPANY_EMAIL_DOMAIN` falls back to `"yourcompany.com"` if unset. *(Note: `profiles-server.ts:129` JSDoc `/dashboard` → `/client` is a code comment outside this spec file.)*
*   **Rationale:** Minor precision fixes eliminate factual nits in the technical baseline.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** All four points are directly verifiable in `060`, `062`, `actions.ts`, `schemaCapabilities.ts`, and `labels.ts:619`.
*   ***Proposed Edit:***
    *   Location: Lines 116, 122, 127, 167, 186
    *   Change: Cite `060`/`062` accurately for `guard_external_task_update()` (introduced in `060`, extended in `062`); note `updateUserRoleAction` delegates last-admin enforcement to `admin_update_user_role`; clarify `getSchemaCapabilities()` caches in browser memory only (not shared with Next.js API routes/Server Actions); note the `"yourcompany.com"` default when `NEXT_PUBLIC_COMPANY_EMAIL_DOMAIN` is unset.

### [N4: Define Acronyms & Domain Labels on First Use] [`Comprehension`] - Severity: Nit
*   **Affected Scope:** [Lines 11-189](docs/egm-review-auth/as_built_auth_isolation_spec.md#L11-L189) (throughout)
*   **Discrepancy Description:** `SB`, `CE`, `SR`, `Phase 1`/`Phase 2`, `albelxghvdxwooskyzfe`, `INT_SB_Workspace`, `/today`, `sanitizeTaskForExternal`, and `WBS display_number` appear without first-use expansion or definition.
*   **Rationale:** Expanding abbreviations once makes the specification immediately legible to external reviewers and new engineers.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Minor inline expansions with minimal word-count cost.
*   ***Proposed Edit:***
    *   Location: First occurrence of each term in `as_built_auth_isolation_spec.md`
    *   Change: Expand `SB` (`Standard Bio`), `CE` (`Client Engineer / Customer`), `SR` (`Service Role`), `WBS` (`Work Breakdown Structure`), label `albelxghvdxwooskyzfe` as *(Supabase production project ref)*, `INT_SB_Workspace` as *(internal Standard Bio test project)*, `/today` as *(internal daily focus view)*, `Phase 1`/`Phase 2` as *(MCP read-only MVP vs. planned write/OAuth expansion)*, and briefly define `sanitizeTaskForExternal` (strips internal-only task links) in the Appendix.

### [N5: UUID-Bound `project_users.user_id` Enhancement] [`Inventive Catalyst`] - Severity: Nit
*   **Affected Scope:** [Lines 178-180](docs/egm-review-auth/as_built_auth_isolation_spec.md#L178-L180) (`### Security & Privacy Risks` #6)
*   **Discrepancy Description:** Suggests adding a nullable `user_id uuid` column to `project_users` auto-claimed inside `ensure_user_profile()` to replace email-string RLS joins over time.
*   **Rationale:** Good future hardening idea, but already surfaced under Risk #6 and covered cleanly inside M6 (`Alternatives Considered`).
*   ***AI Suggestion:*** DECLINE
*   ***Justification:*** Nit-level future enhancement; adding a separate design subsection would expand an as-built baseline spec unnecessarily beyond the brief mention already planned in M6/Risk #6.
*   ***Proposed Edit:***
    *   Location: N/A
    *   Change: None (recorded; referenced briefly inside Risk #6 under M6).

### [N6: MCP WBS Projection Replacing `SELECT *` in `readService.ts`] [`Inventive Catalyst`, `Zoom Out`] - Severity: Nit
*   **Affected Scope:** [Line 188](docs/egm-review-auth/as_built_auth_isolation_spec.md#L188) (`### Performance, Operational & Rollback Constraints`)
*   **Discrepancy Description:** Replace full-row `SELECT *` in `readService.ts` WBS lookup with minimal `(id, parent_task_id, task_number)` projection.
*   **Rationale:** Valid code optimization already folded into M1's proposed edit.
*   ***AI Suggestion:*** DECLINE
*   ***Justification:*** Duplicate of the WBS projection mitigation already included in M1; no separate spec edit needed.
*   ***Proposed Edit:***
    *   Location: N/A
    *   Change: None (covered by M1).
