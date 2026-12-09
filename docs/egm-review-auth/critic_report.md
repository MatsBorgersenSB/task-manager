# Stage 7: Critic Review Report

**Target:** `C:\Users\aar20\Task_manager\docs\egm-review-auth\as_built_auth_isolation_spec.md` (`FeatureRange: 1..220`)  
**Standards:** `feature-spec-standard.md` (`egm-design`, `egm-structural`); persona standard (`egm-style`)

## Reviewer Status

| Reviewer | Status | Agent Record |
| --- | --- | --- |
| `egm-design` | completed | `94f4559b-7caf-455d-b75f-772392bb38d1` |
| `egm-structural` | completed | `19bdb916-df90-41b5-a239-eb4ab6356302` |
| `egm-style` | completed | `21031bf6-99c0-4fd2-ac6b-e9bd785298f7` |

---

## Part 1: Design Critic (`egm-design`) — 5 Blockers, 4 Majors, 1 Nit

### DC-1: `/api/mcp` Violates Its "Fail-Closed" and `projects.mcp_enabled` Opt-In Guarantees — Severity: 🔴 Blocker
- **Affected Scope:** Spec lines 26, 62–67, 128–129; `api/mcp/route.ts`, `lib/integrations/auth.ts`, `readService.ts`, `063_integration_tokens_and_mcp.sql`
- **Discrepancy Description:** `integration_tokens` permits `client_type IN ('claude_mcp', 'second_brain', 'api')` and `authenticateIntegrationToken` accepts all three on `/api/mcp`, yet `isProjectEligibleForPrincipal` (`readService.ts:61–69`) enforces `row.mcp_enabled === true` only when `principal.clientType === "claude_mcp"`, returning `true` unconditionally for `'second_brain'` and `'api'` tokens (exposing client-shared projects with `mcp_enabled = false`). Additionally, when `mcp_enabled` is absent, `!row.is_shared` fails open for all internal projects.
- **Recommendation:** Enforce `mcp_enabled === true` unconditionally on `/api/mcp` (or restrict `/api/mcp` to `claude_mcp`), change missing-column fallback to `return false`, and align the spec.

### DC-2: Banned / Access-Denied Users Retain Indefinite `/api/mcp` Access — Severity: 🔴 Blocker
- **Affected Scope:** Spec lines 25–26, 56–67, 128–129, 161–183; `lib/integrations/auth.ts`, `lib/admin/user-access.ts`, `063`, `064`
- **Discrepancy Description:** `admin_set_user_access` (`064`) and `setAuthUserDenied` update only `auth.users.banned_until` and `raw_app_meta_data.access_denied`; they do not revoke `public.integration_tokens`, and `authenticateIntegrationToken` checks only `public.profiles.role`. Because `expires_at` is nullable, banned internal users keep indefinite MCP read access. `is_internal_user()` / `is_admin()` also do not check ban status, leaving active browser JWTs valid until expiry.
- **Recommendation:** Automatically revoke active `integration_tokens` on ban inside `admin_set_user_access` and `setAuthUserDenied`, check `auth.users` ban status in `authenticateIntegrationToken`, and document session/token revocation guarantees in Risks.

### DC-3: Fail-Open Schema-Drift Fallbacks Break Client/Internal Isolation + Cross-Project Bulk Mutation Bug in `/api/chat` — Severity: 🔴 Blocker
- **Affected Scope:** Spec lines 27, 46–49, 124–127, 130–131; `api/chat/route.ts`, `compactColumns.ts`, `db-mapper.ts`, `visibility.ts`, `060`
- **Discrepancy Description:**
  1. `CLIENT_COMPACT_TASK_SELECT_BASE` and `CLIENT_TASK_SELECT_BASE` omit `visibility_scope`; on fallback, `/api/chat` skips `.eq("visibility_scope", "internal_client")` and `isClientVisibleTask(undefined)` returns `true` (fail-open).
  2. In `api/chat/route.ts:63–95`, `projectId` is optional; omitting `projectId` executes `UPDATE public.tasks ... WHERE task_number = taskId` across **all** accessible projects (`.limit(1)` applies only after the `UPDATE`).
  3. `can_access_project()` (`060:73–90`) falls through to allowing any external user into any `is_shared = true` project when `public.project_users` does not exist.
  4. `payloadToRow(payload, "client")` (`db-mapper.ts:212–258`) unconditionally copies `intervention_hours`, `parent_task_id`, `project_id`, `bucket_id`, and `board_label_ids` without checking `mode === "client"`.
- **Recommendation:** Keep `visibility_scope` mandatory in client column sets (fail closed when absent), require `projectId` or task UUID in `/api/chat` `completeTask`, make `can_access_project()` return `false` if `project_users` is absent, and gate structural fields in `payloadToRow` for client mode.

### DC-4: Unverified Caller-Controlled Parameters on `ensure_user_profile(user_email, company_domain)` RPC — Severity: 🔴 Blocker
- **Affected Scope:** Spec lines 22, 105, 115–116; `lib/profiles-server.ts`, `lib/roles.ts`
- **Discrepancy Description:** `bootstrapProfileOnServer` calls `supabase.rpc("ensure_user_profile", { user_email: user.email, company_domain: COMPANY_DOMAIN })` with the user's authenticated client. Without server-side verification inside Postgres (not verified or specified in the doc), a browser caller could invoke `POST /rest/v1/rpc/ensure_user_profile` directly with a spoofed `company_domain` or `user_email` to self-assign `role = 'internal'`.
- **Recommendation:** Audit and document `ensure_user_profile` enforcement; remove caller-supplied `user_email` and `company_domain` parameters (derive verified email from `auth.users` via `auth.uid()` and read company domain from Postgres config or an `auth.users` trigger).

### DC-5: Undocumented Cross-Tenant / Cross-Table RLS Leaks and Unmitigated High-Risk Standard Gaps — Severity: 🔴 Blocker
- **Affected Scope:** Spec lines 35–40, 81–87, 108–110, 161–174; `045`, `060`, `062`
- **Discrepancy Description:**
  1. **Cross-tenant PII leak in `profiles` RLS (`045:41–54`):** `"Read profiles for visible comments"` allows any authenticated user to read `public.profiles` for any author of any `comments.type = 'client'` row with no `can_access_project` check, leaking emails/roles/display names across unrelated customers.
  2. **Internal task discovery via `task_dependencies` (`060:205–208`):** Checks only `can_access_project(project_id)` without checking `visibility_scope = 'internal_client'` on linked tasks.
  3. **Unaudited PostgREST tables:** `comments`, `areas`, `activity_logs`, `project_activity`, `user_notifications`, `conversations`, `messages`, `project_buckets`, and `project_board_labels` have no RLS audit in the spec.
  4. **Incomplete unguarded column inventory:** `guard_external_task_update` (`062`) also omits `parent_task_id`, `links`, `task_number`, `created_by`, `acknowledged_by`, `acknowledged_at`, and `source_template_task_id`.
  5. **Unmitigated High Risks:** Risks #1–#3 acknowledge gaps remain unmitigated with no target remediation plan or acceptance criteria.
- **Recommendation:** Scope `profiles` comment-author RLS via `can_access_project()`, filter `task_dependencies` by `visibility_scope = 'internal_client'`, add a complete table-by-table RLS isolation matrix, invert `guard_external_task_update` to an explicit `BEFORE INSERT OR UPDATE` allowlist, and add remediation targets.

### DC-6: Missing Alternatives & False Dichotomies in "Alternatives Considered" — Severity: 🟡 Major
- **Affected Scope:** Spec lines 31–40, 133–158, 170–181
- **Discrepancy Description:** Omits trade-off analysis for: (1) Postgres column `REVOKE`/`GRANT` or restricted client SQL view/RPC (raised in Open Question 1 but absent from Alternative C), (2) shared App Router `layout.tsx` guards (absent from Alternative B), (3) deploy-time schema version/drift gate, and (4) UUID-keyed `project_users`.
- **Recommendation:** Add concrete technical and operational evaluations for all four options.

### DC-7: `/api/mcp` Correctness, Schema-Lag, and Scalability Defects (`readService.ts` & `auth.ts`) — Severity: 🟡 Major
- **Affected Scope:** Spec lines 27, 65–67, 128–129, 188; `readService.ts`, `auth.ts`
- **Discrepancy Description:**
  1. `listProjectChanges` (`readService.ts:296–299, 339–344`) orders by `updated_at DESC` with `.limit(limit)` and advances `next_cursor` to the newest timestamp—permanently dropping older changed tasks when > `limit` tasks change since `since` (and re-emitting boundary rows via `.gte`).
  2. `assertAccessibleProject` fetches all `projects` rows without SQL `WHERE` pushdown; `listProjectChanges` runs unbounded concurrent full-project `SELECT * FROM tasks` queries for WBS numbering.
  3. `auth.ts:167–173` updates `last_used_at` via an unawaited `void Promise.resolve(...)` promise that Vercel serverless can terminate on response flush.
  4. *(Reviewer also cited `INTEGRATION_COMMENT_SELECT_COLUMN_SETS[1]`/`[2]` as identical; parent verification notes line 29 actually omits `updated_at`, verified by unit test `mcpReadOnly.test.ts`.)*
- **Recommendation:** Switch `listProjectChanges` to ascending `(updated_at, id)` keyset pagination, push project filters into SQL, compute/materialize WBS numbers in SQL, and await or schedule `last_used_at` via Next.js `after()`.

### DC-8: Missing Cost, Quota, and Rate-Limiting Safeguards on `/api/chat` and `/api/mcp` — Severity: 🟡 Major
- **Affected Scope:** Spec lines 17, 94–99, 185–189; `api/chat/route.ts`, `api/mcp/route.ts`
- **Discrepancy Description:** Neither `/api/chat` (backed by paid `OPENAI_API_KEY`, accessible to external clients) nor `/api/mcp` has rate limiting, per-user/token quotas, or cost caps.
- **Recommendation:** Specify and enforce per-user/token sliding-window rate limits and daily OpenAI budget caps.

### DC-9: Unspecified Entry Surfaces (`/api/access/session`, `/share/*`) & Admin Mutation Consistency Risks — Severity: 🟡 Major
- **Affected Scope:** Spec lines 17, 60, 95, 120–123; `admin/actions.ts`, `lib/admin/audit.ts`, `user-access.ts`
- **Discrepancy Description:** `/api/access/session` and `/share/*` are never specified; `updateUserEmailAction` (`actions.ts:165–180`) has split-brain risk when Auth Admin rollback fails unchecked; `recordAdminAuditLog` silently drops audit entries when `write_audit_log` is missing; `loadAdminTarget` has a TOCTOU last-admin race; `listDeniedUserIds` uses an unbounded `while (true)` pagination loop.
- **Recommendation:** Specify `/api/access/session` and `/share/*`, enforce last-admin checks atomically in SQL (`FOR UPDATE`), alert/fail on email rollback or missing audit logging for destructive deletes, and bound Auth pagination.

### DC-10: Minor Factual & Operational Inconsistencies — Severity: 🟢 Nit
- **Affected Scope:** Spec lines 122, 130–131, 186; `admin/actions.ts`, `profiles-server.ts`, `roles.ts`
- **Discrepancy Description:** `updateUserRoleAction` delegates last-admin enforcement to RPC rather than action-layer `loadAdminTarget`; server routes do not share browser `getSchemaCapabilities()` caching; `NEXT_PUBLIC_COMPANY_EMAIL_DOMAIN` defaults silently to `"yourcompany.com"`; `profiles-server.ts:129` JSDoc says `/dashboard` while code redirects external users to `/client`.

---

## Part 2: Structural Review (`egm-structural`) — 0 Blockers, 3 Majors, 5 Nits

### ST-1: Header Hierarchy Violation on `### Additional Resources` — Severity: 🟡 Major
- **Affected Scope:** Lines 191–193
- **Discrepancy Description:** `### Additional Resources` is H3 after a document-level horizontal rule, nesting it under `## Non-Functional Requirements`. Promote to `## Additional Resources` (H2).

### ST-2: Out-of-Order `## Open Questions` Section — Severity: 🟡 Major
- **Affected Scope:** Lines 35–40
- **Discrepancy Description:** Placed before CUJs and Architecture while forward-referencing undocumented triggers, modules, and migrations. Relocate after `## Alternatives Considered` or `## Non-Functional Requirements`.

### ST-3: Sibling Asymmetry & Missing Mitigations in `### Performance, Operational & Rollback Constraints` — Severity: 🟡 Major
- **Affected Scope:** Lines 159–189
- **Discrepancy Description:** Switches from the numbered `Failure mode / Current mitigation` schema of `### Security & Privacy Risks` to flat bullets and omits mitigations for probing overhead and linear MCP task loading.

### ST-4: Lonely Subsection Under `## Technical Plan (Architecture)` — Severity: 🟢 Nit
- **Affected Scope:** Lines 68–131
- **Discrepancy Description:** Only one H3 (`### Component & Responsibility Mapping`) under H2; add a sibling H3 before the ASCII diagram (e.g., `### System Topology & Enforcement Boundaries`).

### ST-5: Inconsistent Unordered List Markers (`*   ` vs `- `) — Severity: 🟢 Nit
- **Affected Scope:** Lines 115–130, 163–183 vs. top-level lists
- **Discrepancy Description:** Standardize unordered list markers uniformly across top-level and nested lists.

### ST-6: Inconsistent Bold Lead-In Colon Placement (`**Label:**` vs `**Label**:`) — Severity: 🟢 Nit
- **Affected Scope:** Lines 46–66, 137–157 vs. rest of document
- **Discrepancy Description:** Standardize bold lead-in punctuation to one convention.

### ST-7: Sub-Bullet & File Citation Asymmetry in `### Component & Responsibility Mapping` — Severity: 🟢 Nit
- **Affected Scope:** Lines 113–130
- **Discrepancy Description:** Item 3 uses bold sub-labels while items 1, 2, 4, and 5 use unlabeled bullets; parenthetical citations mix full paths, bare filenames, and truncated migration numbers.

### ST-8: Unlinked & Unsynchronized `Additional Resources` List — Severity: 🟢 Nit
- **Affected Scope:** Lines 145, 171, 181, 193–220
- **Discrepancy Description:** Uses plain inline code instead of relative Markdown links; omits several body-cited files (`apply_missing_prod_migrations.sql`, `api.ts`, `schemaCapabilities.ts`, `schemaFallback.ts`, `lib/supabase.ts`, `mcpReadOnly.test.ts`, `create-integration-token.ts`, `003`/`004`/`005`/`053`) while listing unreferenced `docs/MCP_PHASE1_WALTER_TEST_GUIDE.md`; `*Drafted with EGM*` lacks a separating HR.

---

## Part 3: Technical Style Review (`egm-style`) — 0 Blockers, 9 Majors, 8 Nits

### SY-1: Uncalibrated claim on `/api/mcp` fail-closed `mcp_enabled` enforcement — Severity: 🟡 Major
- **Affected Scope:** Lines 25, 66, 129, 177 (`CALIBRATE`)
- **Discrepancy Description:** `mcp_enabled === true` applies only to `client_type = 'claude_mcp'`; `'second_brain'` and `'api'` bypass it, and missing-column fallback fails open on `!row.is_shared`.

### SY-2: Uncalibrated claim on `payloadToRow(payload, "client")` field stripping — Severity: 🟡 Major
- **Affected Scope:** Lines 47, 125, 168 (`CALIBRATE`)
- **Discrepancy Description:** `payloadToRow` still copies `intervention_hours`, `parent_task_id`, `project_id`, `bucket_id`, and `board_label_ids` in client mode; without a `BEFORE INSERT` guard, direct PostgREST `INSERT` can populate all SB-internal columns.

### SY-3: Misattributed redirect-loop evidence in Alternative B — Severity: 🟡 Major
- **Affected Scope:** Lines 144–145 (`CALIBRATE`)
- **Discrepancy Description:** `frontend/src/middleware.ts` lines 24–26 explain avoiding redirects away from `/login`, not excluding role gating from middleware.

### SY-4: Mischaracterization of primary service-role admin operations as "fallbacks" — Severity: 🟡 Major
- **Affected Scope:** Line 122 (`CALIBRATE`)
- **Discrepancy Description:** `deleteUserAction` and `updateUserEmailAction` call `createServiceRoleClient()` as primary steps, not fallbacks; only `setUserAccessDenied` uses it as a pre-059 fallback.

### SY-5: Self-contradictory phrasing in Rollback Constraints — Severity: 🟡 Major
- **Affected Scope:** Line 188
- **Discrepancy Description:** *"breaking schema changes must be additive and backward-compatible"* is a logical contradiction.

### SY-6: Uncalibrated "Current mitigation" claims in Risks #1, #3, and #5 — Severity: 🟡 Major
- **Affected Scope:** Lines 165, 171, 177 (`CALIBRATE`)
- **Discrepancy Description:** Frontend select lists do not mitigate direct PostgREST JWT queries (Risk #1) and still select `visibility_scope`; `schemaCapabilities.ts` does not probe or mitigate missing RLS (`060`/`062`) and unexecuted `apply_missing_prod_migrations.sql` is not an active mitigation (Risk #3); Risk #5 cites `mcpReadOnly.test.ts` without verified invariants.

### SY-7: Hyperbole, overclaim, and inverted terminology in Alternative C — Severity: 🟡 Major
- **Affected Scope:** Line 149 (`CALIBRATE`)
- **Discrepancy Description:** *"true database-enforced"*, *"structurally impossible"*, *"client-field leakage"* (inverted: should be SB-internal field leakage), and overclaiming removal of all triggers on `public.tasks`.

### SY-8: Non-question status caveat in `## Open Questions` duplicating Risk #3 — Severity: 🟡 Major
- **Affected Scope:** Line 40 (`RELOCATE` / `DROP`)
- **Discrepancy Description:** Bullet 4 asks no question, uses hedging (*"relies heavily on"*), and duplicates Risk #3.

### SY-9: Uncalibrated scaling and timeout claim in MCP Serverless Limits — Severity: 🟡 Major
- **Affected Scope:** Line 189 (`CALIBRATE`)
- **Discrepancy Description:** `listProjectChanges` scales with affected projects × tasks × changed rows (not simply linear in one project's task count), and *"within Vercel serverless timeouts"* is unmeasured.

### SY-10 to SY-17: Technical Style Nits — Severity: 🟢 Nit
- **Affected Scope:** Lines 11, 15, 37–38, 47, 60, 70, 127, 138, 156, 164, 167, 176, 182–183
- **Discrepancy Description:** Migration `060` (not `062`) introduced `guard_external_task_update()` (`062` extended it); `recordAdminAuditLog` / `064` audit logging is conditional/best-effort; minor filler/redundancy (`two distinct user groups`, `currently running in the repository`, `close collaboration`, `At the same time`, `four distinct`, `Doubles`, `significantly`); 75-word run-on sentence in CUJ 1; tacked-on `created_by` issue in Risk #5 and change-log tense (`now calls`) in Risk #7; verbatim duplication between Open Questions and Security Risks #1–#2.
