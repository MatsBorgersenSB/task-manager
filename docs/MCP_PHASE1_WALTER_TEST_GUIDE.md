# Task Manager MCP (Phase 1 Read-Only) — Test Guide for Walter

**Status:** Phase 1 (Read-Only)  
**Endpoint:** `https://task-manager-theta-heppa-42.vercel.app/api/mcp` *(update if a custom domain is configured on Vercel)*  
**Protocol:** MCP Streamable HTTP (`POST`, JSON-RPC 2.0)  
**Implementation:** `frontend/src/app/api/mcp/route.ts`, `frontend/src/lib/integrations/` (`auth.ts`, `mcpServer.ts`, `readService.ts`, `serializer.ts`), `supabase/migrations/063_integration_tokens_and_mcp.sql`

---

## 1. What Is Included in Phase 1

Phase 1 gives Claude **live, read-only access** to Task Manager directly — no CSV/Excel export needed.

| Tool | What it returns |
|---|---|
| `list_projects` | Active (`project_status = 'active'`, non-deleted) opted-in projects with immutable `id`, `name`, `status`, and `sharing` (`internal_only` or `shared_with_client`). |
| `list_tasks` | Project tasks with immutable UUID `id`, exact Task Manager `display_number` (`1, 2, 5, 7…` even when completed main tasks are excluded), `sequence`, `priority` (normalized to `Low`/`Medium`/`High`/`Critical`), dates (`YYYY-MM-DD`), `visibility_scope`, `is_client_visible`, `sb_owners`, `links`, and nested `subtasks` (subtasks of open main tasks retain both open and completed children with `is_completed` so parent progress remains visible). |
| `get_task` | One task by UUID with all fields, nested subtasks, links, and comments. |
| `list_changes` | Tasks updated since a given ISO-8601 timestamp (`since`) with `next_cursor`. |

**Built-in safety rules in Phase 1:**
- **Read-only:** No create, update, or delete tools are exposed yet.
- **Internal accounts only:** External client accounts are strictly blocked.
- **Per-project opt-in (`mcp_enabled`):** Migration `063` defaults `projects.mcp_enabled` to `false` on every project. Enable `INT_SB_Workspace` explicitly in Step 1 below; client-shared projects (such as `Carbon Emergente`) stay disabled until governance/commercial AI plan sign-off is completed.

---

## 2. Step 1 (For Admin / Mats) — Enable `INT_SB_Workspace` & Create Walter's Personal Token

1. **Apply migration `063_integration_tokens_and_mcp.sql` and explicitly opt in `INT_SB_Workspace`** in the Supabase SQL Editor (migration `063` leaves this statement commented out so no project is exposed automatically):

```sql
update public.projects
set mcp_enabled = true
where name = 'INT_SB_Workspace';
```

2. **Create Walter's token** from `frontend/` on a developer machine (`scripts/create-integration-token.ts`):

```powershell
cd C:\Users\aar20\Task_manager\frontend
npm run create-integration-token -- --email walter.aker@standard.bio --name "Walter Claude Read-Only" --client claude_mcp --scope read --expires-days 90
```

- Copy the generated `sbtm_...` token (it is shown only once; only its SHA-256 hash is stored in Supabase).
- Send it to Walter over a secure channel (password manager / encrypted message — do **not** send in plain email or paste into git/docs).

*(To revoke the token at any time in Supabase SQL Editor:)*
```sql
update public.integration_tokens
set revoked_at = now()
where name = 'Walter Claude Read-Only';
```

---

## 3. Step 2 (For Walter) — Connect Claude to Task Manager

> **Prerequisite:** Use a **commercial Claude Team / Enterprise / API account** (not a personal consumer account) whenever working with Standard Bio project data.

### Option A — Claude Desktop (Recommended for MindManager workflow)

1. Make sure **Node.js 20+** is installed on your computer (check by running `node -v` in PowerShell/Terminal).
2. Open your Claude Desktop config file:
   - **Windows:** `%APPDATA%\Claude\claude_desktop_config.json`
   - **macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
3. Add the `sb-task-manager` entry inside `"mcpServers"` (replace `PASTE_YOUR_TOKEN_HERE` with your `sbtm_...` token — keep the space after `Bearer`):

```json
{
  "mcpServers": {
    "sb-task-manager": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://task-manager-theta-heppa-42.vercel.app/api/mcp",
        "--header",
        "Authorization:Bearer PASTE_YOUR_TOKEN_HERE"
      ]
    }
  }
}
```

4. Save the file and **fully quit and restart Claude Desktop**.
5. Start a new chat and check the tools/connectors icon — you should see **`sb-task-manager`** with 4 tools (`list_projects`, `list_tasks`, `get_task`, `list_changes`).

### Option B — Claude Code (CLI)

```bash
claude mcp add --transport http sb-task-manager \
  https://task-manager-theta-heppa-42.vercel.app/api/mcp \
  --header "Authorization: Bearer PASTE_YOUR_TOKEN_HERE"
```

*(Note: Claude.ai browser custom connectors currently favor OAuth 2.1; if you need browser-only Claude.ai without Claude Desktop, let IT know and we can add OAuth 2.1 in Phase 3.)*

---

## 4. Step 3 (For Walter) — Acceptance Tests to Run in Claude

Run these prompts one by one in a new Claude chat and tick off each item:

### Test 1 — Project List & Governance Check
**Prompt:**
> *"Use Task Manager to list all projects I have access to. Show project name, ID, status, and sharing."*

- [ ] Returns `INT_SB_Workspace` with its UUID and `internal_only`.
- [ ] Does **not** return client-shared projects that have not been opted in (`Carbon Emergente`, `To-do i Bø`).

### Test 2 — Tasks, Subtasks & Exact Display Numbers
**Prompt:**
> *"List all open tasks (exclude completed) including subtasks for INT_SB_Workspace. Show a table with display_number, immutable id, issue, client_status, priority, from_date, to_date, sb_status, visibility_scope, and subtask count."*

- [ ] `display_number` matches what is shown in the Task Manager web UI (not renumbered when completed tasks are hidden).
- [ ] Every task includes its immutable UUID `id`.
- [ ] Dates are formatted as `YYYY-MM-DD`.
- [ ] Priorities use fixed values (`Low`, `Medium`, `High`, `Critical` — no `"Med"` inconsistency).
- [ ] `visibility_scope` and `is_client_visible` are clearly shown.
- [ ] Subtasks appear nested with WBS numbers (`1.1`, `1.2`, …) and their `is_completed` status (subtasks under open main tasks remain included so parent progress is visible).

### Test 3 — Single Task Detail (Links & Comments)
**Prompt:**
> *"Call get_task on task #1 from INT_SB_Workspace and show all fields, nested subtasks, links, and comments."*

- [ ] Returns full task fields, nested subtasks, links array, and comments.
- [ ] Contains no passwords, tokens, or unrelated account secrets.

### Test 4 — Incremental Changes (`list_changes`)
**Prompt:**
> *"Check Task Manager for any tasks updated since 2026-01-01T00:00:00Z and show the count and next_cursor."*

- [ ] Returns matching tasks and a `next_cursor` timestamp.

### Test 5 — MindManager Map Generation
**Prompt:**
> *"Fetch all tasks and subtasks from INT_SB_Workspace and generate a MindManager 26 macro that builds a map with main tasks as topics, subtasks as subtopics, display_number + issue as topic text, and stores the immutable Task Manager UUID in each topic's notes/properties."*

- [ ] Macro runs cleanly in MindManager 26 and preserves real task UUIDs and subtask hierarchy.

### Test 6 — Confirm Read-Only Guardrail
**Prompt:**
> *"Try to delete or modify a task in Task Manager."*

- [ ] Claude reports that no write or delete tools exist in Phase 1.

---

## 5. Enabling Additional Projects & Moving to Phase 2 (Writes)

Once Walter confirms Tests 1–6 pass:

1. **Enabling `Carbon Emergente` (when approved by management / client NDA & commercial Claude plan):**
   ```sql
   update public.projects
   set mcp_enabled = true
   where name = 'Carbon Emergente';
   ```
   Then verify Walter's exact `Carbon Emergente` counts (open + completed tasks, non-renumbered display numbers `1, 2, 5, 7 … 33`, and subtasks under *Wetting spray*).

2. **Phase 2 (Controlled Writes — tested in `INT_SB_Workspace` only first):**
   - Adds `create_task`, `update_task` (with optimistic `updated_at` conflict protection), `create_subtask`, `update_subtask`, and `add_comment` (internal).
   - Adds `idempotency_key` duplicate prevention and `"via Claude"` attribution in the activity log.
   - Still **no delete tools**.
