# Task Manager — Frontend

Next.js 15 app with Supabase auth, role-gated internal/client views, and PostgreSQL task management.

## Stack

- **Next.js 15** (App Router) + React 19 + TypeScript
- **Tailwind CSS**
- **Supabase** — auth, profiles, tasks, projects, templates, RLS, RPCs

## Environment variables

Copy `.env.local.example` to `.env.local` for local development. Configure required variables on Vercel under **Project Settings → Environment Variables**.

| Variable | Required | Scope | Purpose |
|----------|----------|-------|---------|
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Public | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | Public | Supabase anon key |
| `NEXT_PUBLIC_COMPANY_EMAIL_DOMAIN` | Yes | Public | Domain for `internal` role assignment |
| `SUPABASE_SERVICE_ROLE_KEY` | For admin/MCP/CLI | Server only | Admin delete/email/access fallback, `/api/mcp`, and `scripts/` |
| `SUPABASE_URL` | Optional | Server only | Server-side fallback for `NEXT_PUBLIC_SUPABASE_URL` |
| `ADMIN_DELETE_SECRET` | Optional | Server only | Protects `POST /api/admin/delete-user` |
| `OPENAI_API_KEY` | Optional | Server only | Enables LLM responses in `/api/chat` |
| `NEXT_PUBLIC_RESET_PASSWORD_REDIRECT` | Optional | Public | Password reset redirect target |
| `NEXT_PUBLIC_SITE_URL` | Optional | Public | Base site URL fallback for auth redirects |

## Local setup

```bash
npm install
npm run dev
```

**Windows:** run `start-dev.cmd` in this folder (or `..\start-dev.cmd` from the repo root).

Open http://localhost:3000

## Production build

```bash
npm run build
npm start
```

## Routes

### Pages (`src/app/`)

| Route | Description |
|-------|-------------|
| `/` | Redirects to `/login`, `/client` (external), or `/dashboard` (internal/admin) (`src/app/page.tsx`) |
| `/login`, `/signup`, `/reset-password` | Public authentication pages |
| `/auth/callback` | OAuth / email redirect handler |
| `/client` | Client Project Portal (authenticated users) |
| `/share/project/[id]` | Redirects signed-in user to `/internal?project=…` or `/client?project=…` |
| `/dashboard` | Internal + admin home (external users redirect to `/client`) |
| `/today` | Internal + admin daily focus view |
| `/internal` | Internal Task Manager (`admin` + `internal`) |
| `/internal/archived` | Archived projects view (`admin` + `internal`) |
| `/internal/templates`, `/internal/templates/[id]` | Commissioning project templates (`admin` + `internal`) |
| `/admin`, `/admin/users`, `/admin/access`, `/admin/access/[userId]`, `/admin/lifecycle` | Admin panels (`admin` only) |

### API Routes (`src/app/api/`)

| Route | Description |
|-------|-------------|
| `POST /api/chat` | Role-aware task assistant (`src/app/api/chat/route.ts`) |
| `POST /api/access/session` | Session login/heartbeat/logout telemetry (`src/app/api/access/session/route.ts`) |
| `POST /api/admin/delete-user` | Secret-protected admin auth-user deletion (`src/app/api/admin/delete-user/route.ts`) |
| `POST /api/mcp` | Read-only MCP Streamable HTTP endpoint (`src/app/api/mcp/route.ts`) |

All navigation uses relative paths (`/client`, `/internal`, etc.) — no separate backend URL configuration.

## Tasks & Supabase setup

Tasks are loaded and saved via Supabase (`src/lib/tasks/api.ts`, `src/lib/tasks/db-mapper.ts`).

1. Apply numbered migrations (`001`–`064`) from `../supabase/migrations/` in the Supabase SQL Editor (see `../docs/MIGRATION_DEPENDENCY_MATRIX.md` for dependency order).
2. Optional seed: `../supabase/seeds/commissioning_2026.sql`.
3. Enable auth providers (Email, Google, Microsoft) as needed.
4. Add redirect URLs:
   - `http://localhost:3000/auth/callback`
   - `https://YOUR_PRODUCTION_DOMAIN/auth/callback`

## Roles

Set `NEXT_PUBLIC_COMPANY_EMAIL_DOMAIN` to your company domain:

| Role | Assignment |
|------|------------|
| **admin** | First user, or via invite |
| **internal** | `@yourcompany.com` email, or invite |
| **external** | Other email domains |

## Deploy to Vercel

See the root [README.md](../README.md) and [CONSTITUTION.md](../CONSTITUTION.md) for full deployment steps.

**Summary:** Import repo with **Root Directory** = `frontend`, configure the required environment variables, and set Supabase redirect URLs to `/auth/callback`.

## Project structure

```
src/
  app/                App Router pages + api/{chat,mcp,access,admin}
  components/         UI components (tasks, projects, admin, chat, AppShell, …)
  lib/
    admin/            Admin audit, user access, email correction, auth deletion
    auth.ts           Client auth helpers
    chatbot/          Compact columns, deterministic router, LLM reply
    integrations/     MCP JSON-RPC server, bearer auth, read service, serializer
    profiles-server.ts Server auth + role gates
    projects/         Project CRUD, sharing, lifecycle helpers
    roles.ts          Role types & helpers
    supabase/         SSR client/server/middleware + schemaCapabilities + schemaFallback
    tasks/            Task CRUD, db-mapper, labels, visibility, filters, exports
    templates/        Commissioning template helpers
    ui/               Shared Tailwind class tokens (classes.ts)
  types/              Shared DTO types (e.g. task-compact.ts)
  middleware.ts       Session refresh + unauthenticated redirect on protected routes
```
