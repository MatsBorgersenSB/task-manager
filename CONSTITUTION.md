# Standard Bio Task Manager — AI Development Constitution

**Purpose:** Handover constitution for AI agents and human developers working on this codebase.  
**Product:** Standard Bio Task Manager (internal) + Project Portal (client).  
**Last updated:** 2026-12-16

Read this document before making non-trivial changes. Prefer matching existing patterns over inventing new ones.

---

## 1. Mission

Build and maintain a reliable collaboration system where:

- **Standard Bio (SB) internal staff** manage commissioning / plant tasks with full internal fields, owners, templates, and admin tools.
- **External clients** see only shared projects and **client-visible** tasks through the Project Portal.
- Security is enforced by **Supabase RLS + role gates**, not by UI hiding alone.
- **The product feels as simple and polished as Apple software** — obvious controls, calm UI, and reversible actions.

Company email domain: `standard.bio` (`NEXT_PUBLIC_COMPANY_EMAIL_DOMAIN`).

---

## 2. Non-negotiable principles

1. **Never trust the client for authorization.** Every privileged path must check role in middleware, server components/actions, and/or RLS.
2. **Never put `SUPABASE_SERVICE_ROLE_KEY` in browser code** or any `NEXT_PUBLIC_*` variable. Service role is server/scripts only.
3. **Preserve client/internal separation.** Do not leak SB-only fields into client views, exports, writes, or notifications.
4. **Do not invent a separate backend.** The app is Next.js ↔ Supabase. Prefer RPCs, RLS, and server actions.
5. **Assume production schema may lag.** New columns/tables need migrations *and* runtime fallbacks where the app already uses capability probes.
6. **Do not commit secrets.** `.env.local` is local only. Never print full API keys in logs or chat.
7. **Do not push/deploy or commit unless the user asks.** When asked to deploy, push `main` (Vercel Root Directory = `frontend`).
8. **Prefer small, focused diffs.** Match existing naming, UI (`@/lib/ui/classes`), and file placement.
9. **Apple-bar UX.** Aim for Apple-level simplicity and quality. If a capable user needs a tip, shortcut legend, or buried menu to complete a common action, the UX is not done.

---

## 3. System map

```
Task_manager/
  frontend/                 # Deployable Next.js 15 app (Vercel root)
    src/app/                # Pages: login, signup, reset-password, dashboard, today,
                            #   client, internal/{archived,templates}, admin/{users,access,lifecycle},
                            #   share/project/[id], auth/callback
                            # APIs: /api/chat, /api/mcp, /api/access/session, /api/admin/delete-user
    src/components/         # UI (tasks, projects, admin, chat)
    src/lib/                # Domain logic (tasks, projects, admin, chatbot, integrations, supabase, templates, ui)
    src/middleware.ts       # Session refresh + unauthenticated redirect on protected routes
  supabase/migrations/      # Numbered SQL 001–064 (apply in Supabase SQL Editor)
  supabase/fixes/           # Consolidated production catch-up scripts
  scripts/                  # Service-role TS CLI tools + CSV/SQL seed helpers
  docs/                     # Migration matrix, MCP guide, and ops notes
```

| Layer | Tech |
|-------|------|
| UI | Next.js 15 App Router, React 19, TypeScript, Tailwind |
| Data / Auth | Supabase Postgres + Auth + RLS + RPCs |
| Hosting | Vercel (`frontend/`), branch `main` |
| Optional AI | OpenAI (`OPENAI_API_KEY`) for in-app chat |

There is **no** Express/FastAPI service.

---

## 4. Roles and access

Roles (`frontend/src/lib/roles.ts`): **`admin` | `internal` | `external`**.

Assignment order (DB `ensure_user_profile`):

1. First user → `admin`
2. Pending invite → invited role
3. Email matches company domain → `internal`
4. Else → `external`

| Gate | Where |
|------|--------|
| Middleware | `frontend/src/middleware.ts` — refreshes session cookies and redirects anonymous users to `/login` for protected prefixes (`/dashboard`, `/today`, `/admin`, `/internal`, `/client`, `/share`); does **not** perform role checks |
| Server pages | `requireAdminAccess` / `requireInternalAccess` in `lib/profiles-server.ts`, plus inline `isInternal` checks in `/dashboard`, `/today`, `/internal/templates` |
| Helpers | `isAdmin`, `isInternal` (admin counts as internal) |

**Views:**

- Internal → “Task Manager” (`/internal`, …)
- Client → “Project Portal” (`/client`)
- Access helpers: `lib/viewAccess.ts`

---

## 5. Domain model (learn these names)

| Concept | Rule |
|---------|------|
| **visibility_scope** | `internal` = hidden from clients; `internal_client` = client-visible. Enforce in RLS *and* `lib/tasks/visibility.ts` / API filters. |
| **SB Owners** | Multi-select of admin/internal profiles (`sb_owner`). UI: `SbOwnerSelect`. Load via `fetchAppUsers()`. |
| **project_users** | Project membership (`internal` \| `client`). There is **no** `project_members` / `client_invitations` table — use `project_users` and `invites`. |
| **invites** | Pre-assign role before signup (`public.invites`). |
| **Comments** | Types `client` \| `internal`. |
| **Field mapping** | UI labels (Issue, SB Status, …) ↔ DB columns only through `lib/tasks/db-mapper.ts` and `labels.ts`. |
| **Client-writable fields** | Strict subset; never overwrite SB fields from client mode (`CLIENT_WRITABLE_FIELDS`). |
| **External integrations (MCP)** | `public.integration_tokens` (SHA-256 hashed `sbtm_...` bearer tokens, internal/admin only) + `projects.mcp_enabled` opt-in (default `false`, migration `063`). |

---

## 6. Coding conventions for agents

### Supabase clients

- Browser (SSR/cookie-aware): `lib/supabase/client.ts` (anon key). Avoid adding new imports of legacy browser singleton `lib/supabase.ts`.
- Server Components / actions: `lib/supabase/server.ts`
- Service-role (`createServiceRoleClient()` in `lib/admin/delete-auth-user.ts`, server/scripts only):
  - Privileged Auth Admin (`delete-auth-user.ts`, `update-user-email.ts`, `user-access.ts`)
  - Read-only MCP endpoint `app/api/mcp/route.ts` (uses `lib/integrations/auth.ts` + `readService.ts` to enforce token hash/expiry/revocation, internal-only role, active status, and `projects.mcp_enabled` opt-in because bearer tokens carry no Supabase user JWT)
  - CLI scripts in `scripts/`

### Admin mutations

- Use `"use server"` actions in `app/admin/actions.ts` with `assertAdmin()`.
- Prefer security-definer RPCs (`admin_update_user_role`, `admin_create_invite`, `admin_update_user_email`, `admin_set_user_access`).
- Log sensitive admin actions via `write_audit_log` (inside security-definer RPCs, or via `recordAdminAuditLog` in `lib/admin/audit.ts` for service-role actions such as user deletion and auth-admin fallback; migration `064` adds audit logging to `admin_set_user_access`).

### Schema drift

- Probe optional features with `lib/supabase/schemaCapabilities.ts`.
- Use `schemaFallback.ts` (`isMissingColumnError`, write/select fallbacks) instead of hard-failing on missing columns.
- Migrations live in `supabase/migrations/NNN_snake_name.sql` (next number after latest). Prefer idempotent SQL (`IF NOT EXISTS`, `DROP POLICY IF EXISTS`, `CREATE OR REPLACE`).
- Prefer `is_admin()` / `is_internal_user()` security-definer helpers in RLS — **never** recurse into `profiles` under RLS without those helpers (see migration `045`).

### UI / React

- Prefer existing `ui.*` classes from `lib/ui/classes.ts`.
- Interactive surfaces are client components; auth gates stay on the server.
- Task panel fields go through `panelFields` / `TaskPanelField` — don’t fork one-off editors without need.
- When adding filters/exports, respect internal vs client mode.

### Apple-bar UX (required)

Treat UX quality as a hard product constraint, not polish after the fact.

- **Obvious over clever.** Primary actions must be visible where the user already is. Keyboard shortcuts and context menus are accelerators, not the only path.
- **Symmetric actions.** If A→B is easy (e.g. main task → subtask), B→A must be equally easy and equally discoverable (e.g. subtask → main task).
- **One clear next step.** Prefer a single obvious control over multiple competing entry points that hide the same capability differently.
- **Fewer steps, calm UI.** Remove friction, jargon, and clutter. Match existing `ui.*` patterns; do not invent a new design language.
- **Undo and safety.** Destructive or hierarchy-changing actions should be reversible or clearly confirmed.
- **Bar test.** Before shipping UI: would this feel simple and intentional on an Apple product? If not, simplify discoverability first.

### Scripts

- Run from `frontend/` with `node --env-file=.env.local …` (see `package.json` scripts).
- Env file path is **`frontend/.env.local`**, not repo root.
- Service role must be a real key (`sb_secret_…` or full legacy JWT) — never dashboard masked `eyJ...KEY...` placeholders.

---

## 7. Security red lines

| Do | Don't |
|----|--------|
| Filter client tasks with `isClientVisibleTask` / sanitize | Rely on “hide column in UI” alone |
| Keep service role on server | Bundle service role into client |
| Apply migrations before depending on new RPCs/columns in prod | Assume Vercel deploy applies SQL |
| Use admin email-change flow (RPC + Auth Admin) for typos | Hand-edit `auth.users` inconsistently with `profiles` / `project_users` |
| Preserve UUID references (comments, feed, sessions) when changing emails | Create a second user and orphan history |

**Known caution:** Early migrations opened some task policies; later migrations (014, 037, …) tighten scoping. Production must have current migrations. See `docs/MIGRATION_DEPENDENCY_MATRIX.md`.

---

## 8. Deploy & ops handover

**Local before publish.** Make and check every change on the local app (`frontend`, `npm run dev`, http://localhost:3000) before it is published. Publishing means push to `main` (Vercel) or running new SQL in the Supabase SQL editor. Do not publish a change that has not been exercised locally.

1. **Code deploy:** push to `main` → Vercel builds `frontend/`.
2. **DB deploy:** run new SQL in Supabase SQL Editor (not automatic with Vercel).
3. **Env (Vercel + local):**  
   - Required public: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_COMPANY_EMAIL_DOMAIN`  
   - Server: `SUPABASE_SERVICE_ROLE_KEY` (admin delete/email/access, `/api/mcp`, CLI scripts), optional `SUPABASE_URL` fallback  
   - Optional: `ADMIN_DELETE_SECRET`, `OPENAI_API_KEY`, `NEXT_PUBLIC_RESET_PASSWORD_REDIRECT`, `NEXT_PUBLIC_SITE_URL`  
4. **Auth URLs:** Site URL + `/auth/callback` for production and localhost.
5. **Prod project ref** (documented): `albelxghvdxwooskyzfe`.

### Useful npm scripts (`frontend/`)

| Script | Purpose |
|--------|---------|
| `audit-user-email` | Find an email across auth + public tables |
| `fix-user-email` | Correct email (dry-run / `--confirm`) |
| `delete-user` / `reset-user-password` | Privileged auth ops |
| `restore-shared-project` | Restore client-shared project membership (`scripts/restore-shared-project.ts`) |
| `create-integration-token` | Provision hashed `sbtm_...` MCP/API token for internal/admin users (`scripts/create-integration-token.ts`) |

*(Utility Python helpers `scripts/csv_to_sql_seed.py` and `scripts/sql_seed_to_csv.py` convert commissioning seed files.)*

---

## 9. Decision checklist (before shipping a change)

- [ ] Does this respect **role** and **visibility_scope**?
- [ ] Could a client user see or write SB-only data via API if they craft a request?
- [ ] If schema changed: migration added? Applied in Supabase? Fallback if column missing?
- [ ] Admin-only? Server action + `assertAdmin` / RPC?
- [ ] Field names go through **db-mapper / labels**?
- [ ] No secrets in git or client bundle?
- [ ] UI matches existing `ui` patterns (no random new design language)?
- [ ] Apple-bar UX: common actions obvious and symmetric (not shortcut-/menu-only)?
- [ ] Change was made and checked locally before publish?

---

## 10. Where to look first

| Need | Start here |
|------|------------|
| Task CRUD / filters | `frontend/src/lib/tasks/` |
| Task UI / panel | `frontend/src/components/tasks/` |
| Roles / gates | `lib/roles.ts`, `middleware.ts`, `profiles-server.ts` |
| Admin users / invites / email / access | `app/admin/`, `lib/admin/`, migrations `053`, `059`, `064` |
| Projects / sharing / lifecycle | `lib/projects/`, migrations `037`, `051`, `056` |
| In-app assistant | `app/api/chat/route.ts`, `lib/chatbot/` |
| External MCP / integrations | `app/api/mcp/route.ts`, `lib/integrations/`, migration `063`, `docs/MCP_PHASE1_WALTER_TEST_GUIDE.md` |
| Schema lag / capabilities | `lib/supabase/schemaCapabilities.ts`, `docs/MIGRATION_DEPENDENCY_MATRIX.md` |
| Product overview | `README.md`, `frontend/README.md` |

---

## 11. Amendment rule

Update this Constitution when:

- Auth/role model changes
- A new privileged script or env var is introduced
- Client/internal boundary rules change
- Deploy or migration process changes
- Product UX bar or interaction principles change

Keep it actionable. Prefer linking to code over duplicating long implementation detail.
