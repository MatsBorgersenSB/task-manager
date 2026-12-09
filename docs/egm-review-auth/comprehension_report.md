# Stage 6: Comprehension Test Report

**Target:** `C:\Users\aar20\Task_manager\docs\egm-review-auth\as_built_auth_isolation_spec.md` (`FeatureRange: 1..220`, `DetailedRange: N/A`)  
**GoldfishContext:** None (strict self-containment test)  
**Document Standard:** None

## Reviewer Status

| Reviewer | Status | Agent Record |
| --- | --- | --- |
| `egm-comprehension` | completed | `19f81d01-f8cf-4182-81a2-6bd745dcdfa5` |

---

### What this proposes

This document does not propose a new feature or concrete remediation plan; instead, it specifies the **as-built** authentication, role-based access control, client/internal data isolation, and external-integration baseline currently running in the Standard Bio Task Manager repository so independent reviewers can evaluate structural risks and simplification options. Within that baseline, it frames four open architectural decisions for reviewers to resolve: how to add database-level column read protection on `public.tasks`, whether to expand the `guard_external_task_update` trigger to cover `INSERT` and all non-client-writable columns, whether `/api/mcp` should continue bypassing Postgres RLS via `SUPABASE_SERVICE_ROLE_KEY`, and how to reconcile live production lagging behind repository SQL migrations.

### How the existing system works, per this document

Standard Bio Task Manager is a Next.js 15 + Supabase application with no separate backend service, serving `admin`, `internal`, and `external` users whose roles are stored in `public.profiles` and bootstrapped by `ensure_user_profile`. Next.js Edge Middleware refreshes session cookies and blocks anonymous requests to protected route prefixes, while actual role gating is delegated to Server Components, admin Server Actions, and Next.js API routes. Browser clients talk directly to Supabase PostgREST using user JWTs governed by Postgres RLS (using `SECURITY DEFINER` helpers to avoid `profiles` recursion) and a `BEFORE UPDATE` column-guard trigger on `public.tasks`, while client/internal field separation also relies on frontend column allowlists, payload stripping, and `/api/chat` compact projections. External Claude read-only integrations call `POST /api/mcp` with SHA-256 hashed bearer tokens validated on the server using `SUPABASE_SERVICE_ROLE_KEY`, and frontend schema-capability probing falls back to narrower column sets when manual Supabase migrations lag behind Vercel deployments.

---

### Findings

#### COMP-1: Unexplained Entry Surfaces (`/api/access/session`, `/share`) and Direct-PostgREST Tables (`comments`, `areas`, `activity_logs`) — Severity: 🔴 Blocker
* **Affected Scope**: The Problem (line 17), Technical Plan Architecture Diagram (lines 83–84, 95, 107–108), Component & Responsibility Mapping §2 (line 120)
* **Discrepancy Description & Rationale**: The Problem explicitly identifies `/api/access/session` as one of the core API routes across which cross-role and cross-project exposure must be prevented, and the architecture diagram lists both `/api/access/session` (line 95) and direct browser-to-PostgREST access to `comments`, `areas`, and `activity_logs` (lines 83–84). Likewise, §2 lists `/share` among middleware-protected prefixes (line 120). However, `/api/access/session` and `/share` are never defined, explained, or mentioned anywhere else in the document (no purpose, role checks, or data scope), and `comments`, `areas`, and `activity_logs` disappear from the Table RLS list (lines 107–108) with zero description of their client/internal isolation rules (for example, whether external users can read internal comments or `activity_logs` referencing internal fields). A naive reader cannot evaluate the system's isolation boundaries as stated in the Overview without reading the codebase.

#### COMP-2: Undefined Client Field Allowlists (`CLIENT_WRITABLE_FIELDS`, `CLIENT_TASK_SELECT_COLUMN_SETS`, `CLIENT_COMPACT_TASK_SELECT_COLUMN_SETS`) and Unclear Acronym `CE Comments` — Severity: 🟡 Major
* **Affected Scope**: Open Questions (line 38), CUJ 1 (lines 47–48), Component & Responsibility Mapping §3 (lines 125–126), Security & Privacy Risks §1–2 (lines 165, 168)
* **Discrepancy Description & Rationale**: Multiple sections depend on three project-specific constants—`CLIENT_WRITABLE_FIELDS`, `CLIENT_TASK_SELECT_COLUMN_SETS`, and `CLIENT_COMPACT_TASK_SELECT_COLUMN_SETS`—and Open Question 2 directly asks whether the database trigger should guard "all non-`CLIENT_WRITABLE_FIELDS` columns." None of these constants' column lists are defined anywhere in the document, nor does the spec explain why the `SELECT` constants are plural (`_COLUMN_SETS`, presumably tied to schema-drift fallback tiers). In addition, CUJ 1 refers to `CE Comments` as a client-writable field without defining the acronym `CE` or clarifying whether `CE Comments` and `status` are the full writable set or only examples.

#### COMP-3: Ambiguous `/api/chat` Behavior (Read-Only vs. Command/Mutation Capability) — Severity: 🟡 Major
* **Affected Scope**: The Problem (line 17), CUJ 1 (lines 47–48), Architecture Diagram (lines 93–94), Component & Responsibility Mapping §3 (line 126)
* **Discrepancy Description & Rationale**: CUJ 1 states that an external user "sends a command to `POST /api/chat`," which implies `/api/chat` may execute task mutations or tool actions. Yet the expected outcome (line 48) and §3 (line 126) only explain read-side task projection (`CLIENT_COMPACT_TASK_SELECT_COLUMN_SETS`, `filterClientVisibleCompactRows`, `toCompactTaskHeader`). The document never explains what `/api/chat` actually does, whether it can write data or invoke LLM tools, or how any write actions are authorized in `client` vs. `internal` mode.

#### COMP-4: Ambiguous Fail-Closed Fallback for `/api/mcp` When `mcp_enabled` Is Missing — Severity: 🟡 Major
* **Affected Scope**: Goals (line 25), Component & Responsibility Mapping §4 (line 129)
* **Discrepancy Description & Rationale**: Goal 5 specifies "Fail-Closed External Integrations" requiring "explicit per-project opt-in (`projects.mcp_enabled = true`)." However, line 129 describes filtering by "`mcp_enabled = true` (failing closed on `is_shared = true` if `mcp_enabled` column is absent)." This phrasing is ambiguous to a fresh reader: when `mcp_enabled` does not exist in production, does `/api/mcp` refuse all projects, or does it refuse only `is_shared = true` projects while still exposing non-shared internal projects (which would fail *open* on non-shared projects rather than requiring opt-in)?

#### COMP-5: Underspecified Core Authorization Primitives (`ensure_user_profile`, `project_users` Roles, `can_access_project`, `visibility_scope`, and Sign-In Bans) — Severity: 🟡 Major
* **Affected Scope**: Goals (lines 21–23), Non-Goals (line 31), CUJ 3 (line 59), Architecture Diagram (lines 104–106), Component & Responsibility Mapping §1 & §3 (lines 117, 127)
* **Discrepancy Description & Rationale**: Several foundational authorization mechanisms assume unstated project knowledge:
  * `ensure_user_profile(user_email, company_domain)` (line 117) accepts `company_domain` as a parameter and matches against `NEXT_PUBLIC_COMPANY_EMAIL_DOMAIN`, without stating what invokes it (Postgres auth trigger, Server Component, or browser RPC) or how a client is prevented from passing an arbitrary `company_domain`. It is also unstated whether self-registration is open to any email address, and how admin sign-in bans ("blocks/restores sign-in", line 59) take effect on active JWTs and `/api/mcp` tokens.
  * Line 31 references `project_users` roles (`internal` / `client`), without explaining how those per-project values interact with `public.profiles.role` (`admin` / `internal` / `external`).
  * `can_access_project(project_id)` (lines 106, 127) is never defined—the reader is not told what conditions it evaluates (`is_shared`, `project_users.email`, `deleted_at`, `project_status`, or `is_internal_user()`).
  * Valid values and default semantics for `visibility_scope` are never explicitly declared; only a SQL snippet on line 127 (`coalesce(visibility_scope, 'internal_client')`) reveals indirectly that `NULL` is treated as client-visible.

#### COMP-6: Hand-Waved Schema-Drift Fallback Guarantees and Probe Count Mismatch — Severity: 🟡 Major
* **Affected Scope**: Goals (line 26), Component & Responsibility Mapping §5 (lines 130–131), Performance, Operational & Rollback Constraints (line 187)
* **Discrepancy Description & Rationale**: Goal 6 states that schema-drift probing falls back on missing optional columns/tables "without silently dropping security checks," and §5 lists six undefined capability flags (`projectLifecycle`, `projectUsers`, `taskHierarchy`, `templatePlatform`, `accessCenter`, `boardBuckets`). The document never defines what each capability flag gates or explains *how* fallback behavior preserves security when security-critical tables/columns such as `projectUsers` or `accessCenter` are absent. Additionally, line 131 states the system probes **6** feature capabilities while line 187 states `getSchemaCapabilities()` runs **7** parallel `limit(0)` probes, with no explanation for the seventh probe.

#### COMP-7: Unclear Relationship Between Admin Deletion Paths and Unexplained "Legacy Client" Risk — Severity: 🟡 Major
* **Affected Scope**: CUJ 3 (line 60), Architecture Diagram (lines 96–98), Component & Responsibility Mapping §2 (line 122), Security & Privacy Risks §7 (lines 181–183)
* **Discrepancy Description & Rationale**: CUJ 3 and §2 describe user deletion through Server Actions in `frontend/src/app/admin/actions.ts` invoking `createServiceRoleClient()` Auth Admin APIs, whereas §7 introduces a `TEMPORARY` endpoint `POST /api/admin/delete-user` gated by `ADMIN_DELETE_SECRET` plus admin session. The document never explains whether these are two separate deletion mechanisms, whether the Server Action calls the API route, or why the temporary route exists. Similarly, §7 flags "`frontend/src/lib/supabase.ts` remains alongside SSR clients" as a risk without explaining what the legacy client is, where it is still used, or what concrete failure mode it introduces.

#### COMP-8: Unexplained Migration Numbers (`005`, `014`, `037`, `pre-059`) and Unstated "Permissive Earlier Policies" — Severity: 🟡 Major
* **Affected Scope**: Component & Responsibility Mapping §1–3 (lines 116, 122, 124), Security & Privacy Risks §3 (line 170)
* **Discrepancy Description & Rationale**: The text assumes familiarity with numbered migrations that are neither explained inline nor (in two cases) listed in Additional Resources: `pre-059 access bans` (line 122—migration `059` is never defined or listed), migration `005` (line 116—never defined or listed), and migrations `014` and `037` (line 124—only inferable from filenames at lines 212–213). Likewise, line 170 states that missing `060`/`062` leaves "permissive earlier task policies active in production" without stating what those earlier policies actually allow (e.g., whether external users can read `internal` tasks or other customers' projects).

#### COMP-9: Minor Undefined Terms, Abbreviations, Operational Prerequisites, and Unannotated Resource Paths — Severity: 🟢 Nit
* **Affected Scope**: Goals (line 23), Non-Goals (line 32), Open Questions (lines 37–40), CUJ 1 (line 48), CUJ 2 (line 53), CUJ 4 (lines 64–66), Architecture Diagram (lines 97–99), Component §2–3 (lines 120, 125), Security & Privacy Risks §5 (lines 176–177), Performance Constraints (line 189), Additional Resources (lines 193–218)
* **Discrepancy Description & Rationale**:
  * **Acronyms/abbreviations**: `SB` (used from line 23 onward) is never formally introduced as an abbreviation for Standard Bio; `SR` in the ASCII diagram (lines 97, 99) has no legend.
  * **Project-specific labels & identifiers**: `Phase 1` / `Phase 2` of MCP, `albelxghvdxwooskyzfe`, `INT_SB_Workspace`, `/today`, and `created_by` are referenced without brief definitions.
  * **Vague mechanics & workflow prerequisites**: `sanitizeTaskForExternal`, `npm run create-integration-token` working directory/flags, and `WBS display_number` / function-to-MCP-tool mapping are underspecified.
  * **Additional Resources**: Lines 195–218 list 25 raw repository file paths with no links or brief descriptions.
