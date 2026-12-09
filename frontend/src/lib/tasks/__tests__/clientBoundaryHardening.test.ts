import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  CLIENT_TASK_SELECT_COLUMN_SETS,
  payloadToRow,
  rowToTask,
  type TaskRow,
} from "../db-mapper";

const REPO_ROOT = path.resolve(process.cwd(), "..");

test("B5: every CLIENT_TASK_SELECT_COLUMN_SETS tier includes visibility_scope and omits SB-internal columns", () => {
  const forbidden = [
    "sb_status",
    "sb_priority",
    "sb_owner",
    "sb_note",
    "response_sb",
    "risk",
    "risk_comment",
    "execution_rank",
    "template_notes",
    "registration_date",
  ];

  for (const cols of CLIENT_TASK_SELECT_COLUMN_SETS) {
    assert.equal(
      cols.includes("visibility_scope"),
      true,
      `Every client task select set must include visibility_scope: ${cols}`
    );
    assert.equal(/\bpriority\b/.test(cols), false, `Client select set must omit priority: ${cols}`);
    for (const col of forbidden) {
      assert.equal(cols.includes(col), false, `Client select set must omit ${col}: ${cols}`);
    }
  }
});

test("B3: payloadToRow drops structural and internal fields in client mode while preserving CLIENT_WRITABLE_FIELDS", () => {
  const row = payloadToRow(
    {
      Issue: "Updated title",
      "CE Comments": "Client note",
      status: "In Progress",
      "SB Note": "Injected SB note",
      "SB Status": "Blocked",
      Risk: "High",
      visibility_scope: "internal",
      execution_rank: 1,
      project_id: "proj-other",
      parent_task_id: "parent-1",
      bucket_id: "bucket-1",
      board_label_ids: ["lbl-1"],
      links: [{ id: "l1", name: "x", url: "https://example.com", type: "other" }],
      intervention_hours: 3.5,
    },
    "client"
  );

  assert.equal(row.title, "Updated title");
  assert.equal(row.description, "Client note");
  assert.equal(row.status, "In Progress");
  assert.equal(row.intervention_hours, 3.5);

  assert.equal("sb_note" in row, false);
  assert.equal("sb_status" in row, false);
  assert.equal("risk" in row, false);
  assert.equal("visibility_scope" in row, false);
  assert.equal("execution_rank" in row, false);
  assert.equal("links" in row, false);
  assert.equal("project_id" in row, false);
  assert.equal("parent_task_id" in row, false);
  assert.equal("bucket_id" in row, false);
  assert.equal("board_label_ids" in row, false);
});

test("B3: rowToTask strips template_notes and SB-internal fields in client mode", () => {
  const raw: TaskRow = {
    id: "u-1",
    task_number: 10,
    project_id: "proj-1",
    title: "Commissioning check",
    description: "Client visible",
    status: "Open",
    priority: "High",
    assigned_to: null,
    responsible: "Bob",
    created_by: null,
    created_at: "2026-12-01T00:00:00.000Z",
    updated_by: null,
    updated_at: "2026-12-01T00:00:00.000Z",
    registration_date: "2026-12-01",
    risk: "High",
    risk_comment: "Secret risk",
    date_due: "2026-12-20",
    intervention_date: null,
    intervention_hours: null,
    date_completed: null,
    sb_status: "In execution",
    sb_priority: "Critical",
    sb_owner: "Walter",
    sb_note: "Secret SB note",
    response_sb: "Internal action",
    area_name: null,
    area_code: null,
    visibility_scope: "internal_client",
    parent_task_id: null,
    template_notes: "Internal SOP notes",
    execution_rank: 5,
  };

  const clientTask = rowToTask(raw, "client");
  assert.equal("template_notes" in clientTask, false);
  assert.equal("SB Note" in clientTask, false);
  assert.equal("Risk Comment" in clientTask, false);
  assert.equal("visibility_scope" in clientTask, false);
  assert.equal("execution_rank" in clientTask, false);
});

test("B4/B2/B1 SQL: migration 065 hardens ensure_user_profile, profiles/task_dependencies/can_access_project RLS, and revokes tokens on ban", () => {
  const migrationPath = path.join(
    REPO_ROOT,
    "supabase",
    "migrations",
    "065_harden_auth_and_rls_boundaries.sql"
  );
  assert.equal(fs.existsSync(migrationPath), true, "Migration 065 must exist");
  const sql = fs.readFileSync(migrationPath, "utf8");
  const lower = sql.toLowerCase();

  // B4: ensure_user_profile must not trust caller-supplied company_domain
  assert.equal(lower.includes("create or replace function public.ensure_user_profile"), true);
  assert.equal(
    /email_domain\s*=\s*lower\(trim\(company_domain\)\)/.test(lower),
    false,
    "ensure_user_profile must not compare against caller-supplied company_domain"
  );
  assert.equal(lower.includes("app_auth_settings"), true);

  // B2: can_access_project must require deleted_at is null and fail closed if project_users missing
  assert.equal(lower.includes("create or replace function public.can_access_project"), true);
  assert.equal(lower.includes("deleted_at is null"), true);
  assert.equal(lower.includes("return false;"), true);

  // B2: profiles comment-author policy scoped via can_access_project & internal_client
  assert.equal(lower.includes("read profiles for visible comments"), true);
  assert.equal(lower.includes("can_access_project"), true);

  // B2: task_dependencies policy checks visibility_scope on both predecessor and successor
  assert.equal(lower.includes("scoped users read task dependencies"), true);
  assert.equal(lower.includes("predecessor_task_id"), true);
  assert.equal(lower.includes("successor_task_id"), true);

  // B1: admin_set_user_access revokes active integration_tokens on ban
  assert.equal(lower.includes("create or replace function public.admin_set_user_access"), true);
  assert.equal(lower.includes("integration_tokens"), true);
  assert.equal(lower.includes("revoked_at"), true);
});

test("M2: /admin and /internal enforce server-side layout.tsx subtree role guards", () => {
  const adminLayoutPath = path.join(
    REPO_ROOT,
    "frontend",
    "src",
    "app",
    "admin",
    "layout.tsx"
  );
  const internalLayoutPath = path.join(
    REPO_ROOT,
    "frontend",
    "src",
    "app",
    "internal",
    "layout.tsx"
  );

  assert.equal(fs.existsSync(adminLayoutPath), true, "app/admin/layout.tsx must exist");
  assert.equal(fs.existsSync(internalLayoutPath), true, "app/internal/layout.tsx must exist");

  const adminLayout = fs.readFileSync(adminLayoutPath, "utf8");
  const internalLayout = fs.readFileSync(internalLayoutPath, "utf8");

  assert.equal(adminLayout.includes("requireAdminAccess"), true);
  assert.equal(internalLayout.includes("requireInternalAccess"), true);
});

test("B3 DB boundary: clientBoundary helpers filter strictly to the 10 client-writable DB columns and handle RPC fallback vs 42501 errors", async () => {
  const {
    CLIENT_TASKS_RELATION,
    extractClientWritablePayload,
    clientCreateTaskRpc,
    clientUpdateTaskRpc,
    clientAcknowledgeTaskRpc,
  } = await import("../clientBoundary");

  assert.equal(CLIENT_TASKS_RELATION, "client_tasks");

  const sanitized = extractClientWritablePayload({
    title: "Inspect valve",
    description: "Client comment",
    status: "In Progress",
    responsible: "CE",
    date_due: "2026-12-20",
    intervention_date: "2026-12-15",
    intervention_hours: 2.5,
    date_completed: null,
    area_name: "Area A",
    area_code: "A1",
    // Disallowed columns that MUST be stripped:
    sb_note: "secret",
    sb_status: "Blocked",
    risk: "High",
    priority: "Critical",
    visibility_scope: "internal",
    project_id: "proj-evil",
    parent_task_id: "parent-1",
    bucket_id: "b1",
    board_label_ids: ["l1"],
    execution_rank: 1,
    template_notes: "SOP",
    updated_by: "spoof@evil.com",
  });

  assert.deepEqual(Object.keys(sanitized).sort(), [
    "area_code",
    "area_name",
    "date_completed",
    "date_due",
    "description",
    "intervention_date",
    "intervention_hours",
    "responsible",
    "status",
    "title",
  ]);

  const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];
  const okClient = {
    rpc: async (fn: string, params: Record<string, unknown>) => {
      rpcCalls.push({ fn, params });
      return { data: { id: "t-1", task_number: 1, title: "Inspect valve" }, error: null };
    },
  };

  const created = await clientCreateTaskRpc(okClient as never, "proj-1", {
    title: "Inspect valve",
    sb_note: "must-strip",
  });
  assert.equal(created.supported, true);
  assert.equal(rpcCalls[0].fn, "client_create_task");
  assert.deepEqual(rpcCalls[0].params, {
    p_project_id: "proj-1",
    p_payload: { title: "Inspect valve" },
  });

  const updated = await clientUpdateTaskRpc(okClient as never, "t-1", {
    status: "Complete",
    project_id: "must-strip",
  });
  assert.equal(updated.supported, true);
  assert.equal(rpcCalls[1].fn, "client_update_task");
  assert.deepEqual(rpcCalls[1].params, {
    p_task_id: "t-1",
    p_payload: { status: "Complete" },
  });

  const acked = await clientAcknowledgeTaskRpc(okClient as never, "t-1");
  assert.equal(acked.supported, true);
  assert.equal(rpcCalls[2].fn, "client_acknowledge_task");
  assert.deepEqual(rpcCalls[2].params, { p_task_id: "t-1" });

  // Missing RPC (pre-066) returns supported: false
  const pre066Client = {
    rpc: async () => ({
      data: null,
      error: { code: "PGRST202", message: "Could not find the function public.client_update_task" },
    }),
  };
  const fallbackRes = await clientUpdateTaskRpc(pre066Client as never, "t-1", { status: "Complete" });
  assert.equal(fallbackRes.supported, false);

  // Permission error (42501) MUST throw rather than silently falling back
  const deniedClient = {
    rpc: async () => ({
      data: null,
      error: { code: "42501", message: "External client accounts cannot modify field sb_note" },
    }),
  };
  await assert.rejects(
    () => clientUpdateTaskRpc(deniedClient as never, "t-1", { status: "Complete" }),
    /cannot modify|42501/i
  );
});

test("B3 DB boundary SQL: migration 066 locks public.tasks RLS to internal users and exposes client_tasks view + 3 SECURITY DEFINER RPCs", () => {
  const migrationPath = path.join(
    REPO_ROOT,
    "supabase",
    "migrations",
    "066_database_enforced_client_tasks_boundary.sql"
  );
  assert.equal(fs.existsSync(migrationPath), true, "Migration 066 must exist");
  const sql = fs.readFileSync(migrationPath, "utf8");
  const lower = sql.toLowerCase();

  // Helper for cross-table RLS policies
  assert.equal(lower.includes("create or replace function public.is_client_visible_task"), true);

  // public.tasks direct table access restricted strictly to internal users
  assert.equal(lower.includes("internal users can read tasks"), true);
  assert.equal(lower.includes("internal users can insert tasks"), true);
  assert.equal(lower.includes("internal users can update tasks"), true);

  // client_tasks view defined WITHOUT security_invoker and omitting ALL SB-internal columns
  const viewMatch = sql.match(/create\s+or\s+replace\s+view\s+public\.client_tasks[\s\S]*?;/i);
  assert.ok(viewMatch, "public.client_tasks view must be defined");
  const viewSql = viewMatch[0].toLowerCase();
  assert.equal(viewSql.includes("security_invoker"), false);
  for (const sbCol of [
    "sb_status",
    "sb_priority",
    "sb_owner",
    "sb_note",
    "response_sb",
    "risk",
    "risk_comment",
    "priority",
    "registration_date",
    "execution_rank",
    "template_notes",
    "source_template_task_id",
  ]) {
    assert.equal(
      new RegExp(`\\b${sbCol}\\b`).test(viewSql),
      false,
      `public.client_tasks view must omit SB column ${sbCol}`
    );
  }

  // 3 narrow SECURITY DEFINER client write RPCs returning public.client_tasks
  assert.equal(lower.includes("create or replace function public.client_create_task"), true);
  assert.equal(lower.includes("create or replace function public.client_update_task"), true);
  assert.equal(lower.includes("create or replace function public.client_acknowledge_task"), true);
  assert.equal(lower.includes("returns public.client_tasks"), true);

  // Defense-in-depth BEFORE INSERT OR UPDATE JSONB allowlist trigger
  assert.equal(lower.includes("before insert or update on public.tasks"), true);
  assert.equal(lower.includes("to_jsonb(new)"), true);

  // Cross-table policies hardened via is_client_visible_task (comments + activity_logs + profiles + task_dependencies)
  assert.equal(lower.includes("shared project users can read activity logs"), true);
  assert.equal(lower.includes("authenticated users can read client comments"), true);
  assert.equal(lower.includes("authenticated users can insert client comments"), true);
});
