# Task Manager

Next.js 15 task manager and client project portal with Supabase auth, roles, RLS, and PostgreSQL storage.

## Project structure

```
task_manager/
  frontend/          Next.js 15 app (deploy this to Vercel)
  supabase/
    migrations/      Numbered SQL migrations 001–064 (run in Supabase SQL Editor)
    fixes/           Consolidated production catch-up scripts
    seeds/           Optional seed data (e.g. commissioning tasks)
  scripts/           Service-role TS admin/integration CLIs + CSV/SQL seed utilities
  docs/              Migration dependency matrix, MCP guide, and ops notes
  CONSTITUTION.md    AI / developer handover constitution
  AGENTS.md          Short pointer for AI agents
```

For AI-assisted development, start with **[CONSTITUTION.md](./CONSTITUTION.md)**.

## Local development

1. Run Supabase migrations in your project SQL Editor (see `supabase/migrations/` and **[docs/MIGRATION_DEPENDENCY_MATRIX.md](./docs/MIGRATION_DEPENDENCY_MATRIX.md)**).
2. Copy environment variables:

   ```bash
   cd frontend
   copy .env.local.example .env.local   # Windows
   # Edit .env.local with your Supabase values
   ```

3. Install and start:

   ```bash
   cd frontend
   npm install
   npm run dev
   ```

   **Windows:** double-click `start-dev.cmd` in the repo root, or `frontend\start-dev.cmd`.
   These use `npm.cmd` and avoid PowerShell execution policy issues.

   Open http://localhost:3000

## Deploy to Vercel

### 1. Push to GitHub

```bash
git init
git add .
git commit -m "Prepare task manager for Vercel"
git remote add origin https://github.com/YOUR_ORG/task_manager.git
git push -u origin main
```

### 2. Import project in Vercel

1. Go to [vercel.com/new](https://vercel.com/new) and import your GitHub repository.
2. Set **Root Directory** to `frontend`.
3. Framework preset: **Next.js** (auto-detected).
4. Build command: `npm run build` (default).
5. Output directory: `.next` (default).

### 3. Add environment variables in Vercel

In **Project Settings → Environment Variables**, configure these (see `frontend/.env.local.example`):

| Variable | Required | Scope | Description |
|----------|----------|-------|-------------|
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Public | Supabase project URL (`https://xxx.supabase.co`) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | Public | Supabase anon/public key |
| `NEXT_PUBLIC_COMPANY_EMAIL_DOMAIN` | Yes | Public | Email domain for `internal` role (e.g. `standard.bio`) |
| `SUPABASE_SERVICE_ROLE_KEY` | For admin/MCP/CLI | Server only | Required for admin delete/email/access fallback, `/api/mcp`, and `scripts/` |
| `SUPABASE_URL` | Optional | Server only | Server-side fallback for `NEXT_PUBLIC_SUPABASE_URL` |
| `ADMIN_DELETE_SECRET` | Optional | Server only | Protects `POST /api/admin/delete-user` |
| `OPENAI_API_KEY` | Optional | Server only | Enables LLM replies in `/api/chat` |
| `NEXT_PUBLIC_RESET_PASSWORD_REDIRECT` | Optional | Public | Password reset redirect URL |
| `NEXT_PUBLIC_SITE_URL` | Optional | Public | Base site URL fallback for auth redirects |

### 4. Configure Supabase for production

In **Supabase Dashboard → Authentication → URL Configuration**:

1. **Site URL**: `https://YOUR_APP.vercel.app`
2. **Redirect URLs** (add both):
   - `https://YOUR_APP.vercel.app/auth/callback`
   - `http://localhost:3000/auth/callback` (local dev)

Enable auth providers you use (Email, Google, Microsoft) under **Authentication → Providers**.

### 5. Deploy

Click **Deploy**. After the first deploy, sign up / log in on your production URL and verify:

- `/login`, `/dashboard`, `/client`, `/internal`, `/admin`, `/auth/callback`

### 6. Seed tasks (optional)

If the database is empty, run `supabase/seeds/commissioning_2026.sql` in the Supabase SQL Editor.

## Routes

### Pages (`frontend/src/app/`)

| Route | Access |
|-------|--------|
| `/` | Redirects to `/login`, `/client` (external), or `/dashboard` (internal/admin) |
| `/login`, `/signup`, `/reset-password` | Public |
| `/auth/callback` | OAuth / email confirmation |
| `/client` | Authenticated (Project Portal) |
| `/share/project/[id]` | Authenticated (redirects to `/internal?project=…` or `/client?project=…`) |
| `/dashboard`, `/today` | Admin + internal roles (external redirected to `/client`) |
| `/internal`, `/internal/archived`, `/internal/templates`, `/internal/templates/[id]` | Admin + internal roles |
| `/admin`, `/admin/users`, `/admin/access`, `/admin/access/[userId]`, `/admin/lifecycle` | Admin only |

### API Routes (`frontend/src/app/api/`)

| Route | Access |
|-------|--------|
| `POST /api/chat` | Authenticated (role-aware internal/client task assistant) |
| `POST /api/access/session` | Authenticated (Access Center login/heartbeat/logout tracking) |
| `POST /api/admin/delete-user` | Signed-in admin + `x-admin-delete-secret` header |
| `POST /api/mcp` | Internal/admin `sbtm_...` Bearer token (`docs/MCP_PHASE1_WALTER_TEST_GUIDE.md`) |

## Supabase migrations

Numbered SQL migrations live in `supabase/migrations/` (`001_profiles.sql` through `064_audit_user_access.sql`). Run them in order in the Supabase SQL Editor — Vercel deployments do **not** apply SQL automatically.

See **[docs/MIGRATION_DEPENDENCY_MATRIX.md](./docs/MIGRATION_DEPENDENCY_MATRIX.md)** for dependency chains, execution order, and schema capability flags, and **[frontend/README.md](./frontend/README.md)** for frontend details.
