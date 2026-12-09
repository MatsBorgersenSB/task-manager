import assert from "node:assert/strict";
import test from "node:test";
import {
  authenticateIntegrationToken,
  extractBearerToken,
  generateIntegrationToken,
  hashIntegrationToken,
  type IntegrationPrincipal,
} from "../auth";
import {
  normalizeIntegrationDate,
  normalizeIntegrationPriority,
  serializeProjectTasks,
} from "../serializer";
import {
  getTaskDetails,
  listAccessibleProjects,
  listProjectChanges,
  listProjectTasks,
} from "../readService";
import { handleMcpJsonRpcRequest } from "../mcpServer";
import type { TaskRow } from "../../tasks/db-mapper";

function makeTaskRow(overrides: Partial<TaskRow> & { id: string; task_number: number }): TaskRow {
  return {
    project_id: "proj-1",
    title: `Task ${overrides.task_number}`,
    description: null,
    status: "Pending",
    priority: "Medium",
    assigned_to: null,
    responsible: null,
    created_by: null,
    created_at: "2026-11-01T10:00:00.000Z",
    updated_by: null,
    updated_at: "2026-11-29T12:00:00.000Z",
    registration_date: "2026-11-01",
    risk: null,
    risk_comment: null,
    date_due: null,
    intervention_date: null,
    intervention_hours: null,
    date_completed: null,
    sb_status: null,
    sb_priority: null,
    sb_owner: null,
    sb_note: null,
    response_sb: null,
    area_name: null,
    area_code: null,
    visibility_scope: "internal",
    parent_task_id: null,
    is_milestone: false,
    is_critical: false,
    template_notes: null,
    links: [],
    execution_rank: null,
    ...overrides,
  };
}

/** Minimal in-memory Supabase query mock for deterministic unit tests. */
function createMockSupabase(
  tables: Record<string, Record<string, unknown>[]>,
  options?: {
    missingColumns?: string[];
    authUsers?: Record<
      string,
      {
        id: string;
        email?: string | null;
        banned_until?: string | null;
        app_metadata?: Record<string, unknown>;
      }
    >;
  }
) {
  const missingCols = new Set(options?.missingColumns ?? []);
  const updates: Array<{ table: string; values: Record<string, unknown>; filters: Array<[string, unknown]> }> = [];
  const selectQueries: Array<{ table: string; columns: string; filters: Array<[string, unknown]> }> = [];

  class MockQuery {
    private filters: Array<(row: Record<string, unknown>) => boolean> = [];
    private rawFilters: Array<[string, unknown]> = [];
    private selectedColumns = "*";
    private orderBys: Array<{ col: string; ascending: boolean }> = [];
    private limitCount: number | null = null;
    private singleMode: "none" | "single" | "maybeSingle" = "none";
    private updatePayload: Record<string, unknown> | null = null;

    constructor(private readonly table: string) {}

    select(columns: string) {
      this.selectedColumns = columns;
      return this;
    }

    update(values: Record<string, unknown>) {
      this.updatePayload = values;
      return this;
    }

    eq(col: string, val: unknown) {
      this.rawFilters.push([col, val]);
      this.filters.push((row) => row[col] === val);
      return this;
    }

    in(col: string, vals: unknown[]) {
      const set = new Set(vals);
      this.filters.push((row) => set.has(row[col]));
      return this;
    }

    is(col: string, val: unknown) {
      this.filters.push((row) => (row[col] ?? null) === val);
      return this;
    }

    gte(col: string, val: string) {
      this.filters.push((row) => {
        const cell = row[col];
        return typeof cell === "string" && cell >= val;
      });
      return this;
    }

    gt(col: string, val: string) {
      this.filters.push((row) => {
        const cell = row[col];
        return typeof cell === "string" && cell > val;
      });
      return this;
    }

    order(col: string, opts?: { ascending?: boolean }) {
      this.orderBys.push({ col, ascending: opts?.ascending !== false });
      return this;
    }

    limit(n: number) {
      this.limitCount = n;
      return this;
    }

    single() {
      this.singleMode = "single";
      return this;
    }

    maybeSingle() {
      this.singleMode = "maybeSingle";
      return this;
    }

    private execute() {
      if (this.updatePayload) {
        updates.push({
          table: this.table,
          values: this.updatePayload,
          filters: this.rawFilters,
        });
        return { data: null, error: null };
      }

      selectQueries.push({
        table: this.table,
        columns: this.selectedColumns,
        filters: [...this.rawFilters],
      });

      for (const col of missingCols) {
        if (this.selectedColumns.includes(col)) {
          return {
            data: null,
            error: {
              code: "42703",
              message: `column ${this.table}.${col} does not exist`,
            },
          };
        }
      }

      let rows = [...(tables[this.table] ?? [])].filter((row) =>
        this.filters.every((fn) => fn(row))
      );

      if (this.orderBys.length > 0) {
        rows.sort((a, b) => {
          for (const { col, ascending } of this.orderBys) {
            const av = a[col] ?? "";
            const bv = b[col] ?? "";
            if (av < bv) return ascending ? -1 : 1;
            if (av > bv) return ascending ? 1 : -1;
          }
          return 0;
        });
      }

      if (this.limitCount !== null) {
        rows = rows.slice(0, this.limitCount);
      }

      if (this.singleMode === "maybeSingle") {
        return { data: rows[0] ?? null, error: null };
      }
      if (this.singleMode === "single") {
        if (!rows[0]) {
          return { data: null, error: { code: "PGRST116", message: "No rows found" } };
        }
        return { data: rows[0], error: null };
      }

      return { data: rows, error: null };
    }

    then<TResult1 = unknown, TResult2 = never>(
      onfulfilled?: ((value: { data: unknown; error: unknown }) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) {
      return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
    }
  }

  return {
    from(table: string) {
      return new MockQuery(table);
    },
    auth: {
      admin: {
        getUserById: async (userId: string) => {
          const override = options?.authUsers?.[userId];
          if (override) {
            return { data: { user: override }, error: null };
          }
          const profile = (tables.profiles ?? []).find((p) => p.id === userId);
          if (!profile) {
            return { data: { user: null }, error: { message: "User not found" } };
          }
          return {
            data: {
              user: {
                id: userId,
                email: (profile.email as string | null) ?? null,
                banned_until: null,
                app_metadata: {},
              },
            },
            error: null,
          };
        },
      },
    },
    updates,
    selectQueries,
  };
}

test("generateIntegrationToken and hashIntegrationToken produce stable SHA-256 hashes", () => {
  const generated = generateIntegrationToken();
  assert.ok(generated.rawToken.startsWith("sbtm_"));
  assert.ok(generated.rawToken.length >= 40);
  assert.equal(generated.tokenPrefix, generated.rawToken.slice(0, 12));
  assert.equal(generated.tokenHash, hashIntegrationToken(generated.rawToken));
  assert.equal(generated.tokenHash.length, 64);
});

test("extractBearerToken strictly reads Authorization Bearer header and ignores URL query params", () => {
  const validReq = new Request("https://example.com/api/mcp", {
    headers: { Authorization: "Bearer sbtm_secret_token_123" },
  });
  assert.equal(extractBearerToken(validReq), "sbtm_secret_token_123");

  const queryOnlyReq = new Request("https://example.com/api/mcp?token=sbtm_secret_token_123");
  assert.equal(extractBearerToken(queryOnlyReq), null);

  const basicReq = new Request("https://example.com/api/mcp", {
    headers: { Authorization: "Basic dXNlcjpwYXNz" },
  });
  assert.equal(extractBearerToken(basicReq), null);
});

test("authenticateIntegrationToken allows internal user with read scope and blocks external/revoked/expired/wrong-scope", async () => {
  const internalTok = generateIntegrationToken();
  const externalTok = generateIntegrationToken();
  const revokedTok = generateIntegrationToken();
  const expiredTok = generateIntegrationToken();

  const mock = createMockSupabase({
    integration_tokens: [
      {
        id: "tok-internal",
        user_id: "u-internal",
        name: "Walter Read",
        client_type: "claude_mcp",
        token_hash: internalTok.tokenHash,
        scopes: ["read"],
        allowed_project_ids: null,
        expires_at: null,
        revoked_at: null,
      },
      {
        id: "tok-external",
        user_id: "u-external",
        name: "Client Attempt",
        client_type: "claude_mcp",
        token_hash: externalTok.tokenHash,
        scopes: ["read"],
        allowed_project_ids: null,
        expires_at: null,
        revoked_at: null,
      },
      {
        id: "tok-revoked",
        user_id: "u-internal",
        name: "Revoked",
        client_type: "claude_mcp",
        token_hash: revokedTok.tokenHash,
        scopes: ["read"],
        allowed_project_ids: null,
        expires_at: null,
        revoked_at: "2026-11-28T00:00:00.000Z",
      },
      {
        id: "tok-expired",
        user_id: "u-internal",
        name: "Expired",
        client_type: "claude_mcp",
        token_hash: expiredTok.tokenHash,
        scopes: ["read"],
        allowed_project_ids: null,
        expires_at: "2020-01-01T00:00:00.000Z",
        revoked_at: null,
      },
    ],
    profiles: [
      { id: "u-internal", email: "walter@standard.bio", role: "internal" },
      { id: "u-external", email: "client@carbon.example", role: "external" },
    ],
  });

  const ok = await authenticateIntegrationToken(mock as never, internalTok.rawToken, "read");
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.principal.email, "walter@standard.bio");
    assert.equal(ok.principal.role, "internal");
  }

  const writeDenied = await authenticateIntegrationToken(mock as never, internalTok.rawToken, "write");
  assert.equal(writeDenied.ok, false);
  if (!writeDenied.ok) assert.equal(writeDenied.status, 403);

  const externalDenied = await authenticateIntegrationToken(mock as never, externalTok.rawToken, "read");
  assert.equal(externalDenied.ok, false);
  if (!externalDenied.ok) assert.equal(externalDenied.status, 403);

  const revokedDenied = await authenticateIntegrationToken(mock as never, revokedTok.rawToken, "read");
  assert.equal(revokedDenied.ok, false);
  if (!revokedDenied.ok) assert.equal(revokedDenied.status, 401);

  const expiredDenied = await authenticateIntegrationToken(mock as never, expiredTok.rawToken, "read");
  assert.equal(expiredDenied.ok, false);
  if (!expiredDenied.ok) assert.equal(expiredDenied.status, 401);
});

test("normalizeIntegrationPriority and normalizeIntegrationDate normalize inconsistent DB values", () => {
  assert.equal(normalizeIntegrationPriority("Med"), "Medium");
  assert.equal(normalizeIntegrationPriority("med"), "Medium");
  assert.equal(normalizeIntegrationPriority("medium"), "Medium");
  assert.equal(normalizeIntegrationPriority("HIGH"), "High");
  assert.equal(normalizeIntegrationPriority("critical"), "Critical");
  assert.equal(normalizeIntegrationPriority("low"), "Low");
  assert.equal(normalizeIntegrationPriority(""), null);

  assert.equal(normalizeIntegrationDate("2026-12-15T14:30:00.000Z"), "2026-12-15");
  assert.equal(normalizeIntegrationDate("2026-12-15"), "2026-12-15");
  assert.equal(normalizeIntegrationDate(null), null);
});

test("serializeProjectTasks preserves exact display numbers when completed tasks are excluded and nests subtasks", () => {
  const rows: TaskRow[] = [
    makeTaskRow({
      id: "t1",
      task_number: 1,
      title: "Open #1",
      status: "Pending",
      priority: "Med",
      execution_rank: 2,
      intervention_date: "2026-12-01",
      date_due: "2026-12-15",
      intervention_hours: 4.5,
      sb_owner: "Walter, Mats",
      visibility_scope: "internal_client",
      links: [{ id: "l1", name: "Spec", url: "https://example.com/spec", type: "document" }],
    }),
    makeTaskRow({
      id: "t2",
      task_number: 2,
      title: "Completed #2",
      status: "Complete",
      date_completed: "2026-11-20",
    }),
    makeTaskRow({
      id: "t3",
      task_number: 3,
      title: "Open #3 (Wetting spray)",
      status: "Issue",
      visibility_scope: "internal",
    }),
    makeTaskRow({
      id: "st1",
      task_number: 100001,
      parent_task_id: "t3",
      title: "Check nozzle",
      status: "Pending",
      execution_rank: 1,
    }),
    makeTaskRow({
      id: "st2",
      task_number: 100002,
      parent_task_id: "t3",
      title: "Order gasket",
      status: "Complete",
      date_completed: "2026-11-25",
      execution_rank: 2,
    }),
  ];

  const openOnly = serializeProjectTasks(rows, {
    includeCompleted: false,
    includeSubtasks: true,
  });

  // Main task #2 was completed, so open tasks MUST remain numbered "1" and "3" (NOT renumbered to "1" and "2").
  assert.equal(openOnly.summary.total_main_tasks, 3);
  assert.equal(openOnly.summary.open_main_tasks, 2);
  assert.equal(openOnly.summary.completed_main_tasks, 1);
  assert.equal(openOnly.summary.total_subtasks, 2);
  assert.deepEqual(
    openOnly.tasks.map((t) => ({ id: t.id, display_number: t.display_number })),
    [
      { id: "t1", display_number: "1" },
      { id: "t3", display_number: "3" },
    ]
  );

  // Check normalized fields and client-visibility warning on task 1
  const first = openOnly.tasks[0];
  assert.equal(first.priority, "Medium");
  assert.equal(first.from_date, "2026-12-01");
  assert.equal(first.to_date, "2026-12-15");
  assert.equal(first.effort_hours, 4.5);
  assert.equal(first.sequence, 2);
  assert.deepEqual(first.sb_owners, ["Walter", "Mats"]);
  assert.equal(first.is_client_visible, true);
  assert.ok(first.client_visibility_warning && first.client_visibility_warning.length > 0);
  assert.equal(first.links.length, 1);

  // Check subtasks under task 3
  const third = openOnly.tasks[1];
  assert.equal(third.is_client_visible, false);
  assert.equal(third.client_visibility_warning, null);
  assert.equal(third.subtasks.length, 2);
  assert.deepEqual(
    third.subtasks.map((s) => ({
      id: s.id,
      display_number: s.display_number,
      is_completed: s.is_completed,
    })),
    [
      { id: "st1", display_number: "3.1", is_completed: false },
      { id: "st2", display_number: "3.2", is_completed: true },
    ]
  );
});

test("listAccessibleProjects enforces mcp_enabled opt-in for claude_mcp and excludes deleted projects", async () => {
  const principal: IntegrationPrincipal = {
    tokenId: "tok-1",
    userId: "u-1",
    email: "walter@standard.bio",
    role: "internal",
    clientType: "claude_mcp",
    scopes: ["read"],
    allowedProjectIds: null,
  };

  const mock = createMockSupabase({
    projects: [
      {
        id: "p-internal-enabled",
        name: "INT_SB_Workspace",
        description: null,
        is_shared: false,
        project_status: "active",
        mcp_enabled: true,
        deleted_at: null,
        created_at: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "p-client-disabled",
        name: "Carbon Emergente",
        description: null,
        is_shared: true,
        project_status: "active",
        mcp_enabled: false,
        deleted_at: null,
        created_at: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "p-deleted",
        name: "Old Deleted",
        description: null,
        is_shared: false,
        project_status: "deleted",
        mcp_enabled: true,
        deleted_at: "2026-06-01T00:00:00.000Z",
        created_at: "2026-01-01T00:00:00.000Z",
      },
    ],
  });

  const projects = await listAccessibleProjects(mock as never, principal);
  assert.deepEqual(
    projects.map((p) => p.id),
    ["p-internal-enabled"]
  );
  assert.equal(projects[0].sharing, "internal_only");
});

test("listAccessibleProjects excludes archived and completed projects even when mcp_enabled is true", async () => {
  const principal: IntegrationPrincipal = {
    tokenId: "tok-1",
    userId: "u-1",
    email: "walter@standard.bio",
    role: "internal",
    clientType: "claude_mcp",
    scopes: ["read"],
    allowedProjectIds: null,
  };

  const mock = createMockSupabase({
    projects: [
      {
        id: "p-active",
        name: "INT_SB_Workspace",
        description: null,
        is_shared: false,
        project_status: "active",
        mcp_enabled: true,
        deleted_at: null,
        created_at: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "p-archived",
        name: "Old Archived Plant",
        description: null,
        is_shared: false,
        project_status: "archived",
        mcp_enabled: true,
        deleted_at: null,
        created_at: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "p-completed",
        name: "Completed Commissioning",
        description: null,
        is_shared: false,
        project_status: "completed",
        mcp_enabled: true,
        deleted_at: null,
        created_at: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "p-legacy-no-status",
        name: "Pre-051 Project",
        description: null,
        is_shared: false,
        mcp_enabled: true,
        created_at: "2026-01-01T00:00:00.000Z",
      },
    ],
  });

  const projects = await listAccessibleProjects(mock as never, principal);
  assert.deepEqual(
    projects.map((p) => p.id),
    ["p-active", "p-legacy-no-status"]
  );
});

test("getTaskDetails falls back cleanly when comments.updated_at column is missing (pre-052 schema)", async () => {
  const principal: IntegrationPrincipal = {
    tokenId: "tok-1",
    userId: "u-1",
    email: "walter@standard.bio",
    role: "internal",
    clientType: "claude_mcp",
    scopes: ["read"],
    allowedProjectIds: null,
  };

  const mock = createMockSupabase(
    {
      projects: [
        {
          id: "proj-1",
          name: "INT_SB_Workspace",
          description: null,
          is_shared: false,
          project_status: "active",
          mcp_enabled: true,
          deleted_at: null,
          created_at: "2026-01-01T00:00:00.000Z",
        },
      ],
      tasks: [
        makeTaskRow({
          id: "t-1",
          project_id: "proj-1",
          task_number: 1,
          title: "Valve inspection",
        }),
      ],
      comments: [
        {
          id: "c-1",
          task_id: "t-1",
          user_id: "u-1",
          type: "internal",
          message: "Legacy schema comment",
          created_at: "2026-11-30T08:30:00.000Z",
          profiles: { email: "walter@standard.bio" },
        },
      ],
    },
    { missingColumns: ["display_name", "updated_at"] }
  );

  const detail = await getTaskDetails(mock as never, principal, { taskId: "t-1" });
  const { clearSelectFallbackCache } = await import("../../supabase/schemaFallback");
  clearSelectFallbackCache();
  assert.equal(detail.task.id, "t-1");
  assert.equal(detail.comments.length, 1);
  assert.equal(detail.comments[0].message, "Legacy schema comment");
  assert.equal(detail.comments[0].updated_at, null);
});

test("getTaskDetails and listProjectChanges enforce project access and return comments/links/cursors", async () => {
  const principal: IntegrationPrincipal = {
    tokenId: "tok-1",
    userId: "u-1",
    email: "walter@standard.bio",
    role: "internal",
    clientType: "claude_mcp",
    scopes: ["read"],
    allowedProjectIds: null,
  };

  const mock = createMockSupabase({
    projects: [
      {
        id: "proj-1",
        name: "INT_SB_Workspace",
        description: null,
        is_shared: false,
        project_status: "active",
        mcp_enabled: true,
        deleted_at: null,
        created_at: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "proj-blocked",
        name: "Blocked Client Project",
        description: null,
        is_shared: true,
        project_status: "active",
        mcp_enabled: false,
        deleted_at: null,
        created_at: "2026-01-01T00:00:00.000Z",
      },
    ],
    tasks: [
      makeTaskRow({
        id: "t-1",
        project_id: "proj-1",
        task_number: 1,
        title: "Valve inspection",
        updated_at: "2026-11-30T09:00:00.000Z",
      }),
      makeTaskRow({
        id: "t-blocked",
        project_id: "proj-blocked",
        task_number: 1,
        title: "Secret client task",
        updated_at: "2026-11-30T10:00:00.000Z",
      }),
    ],
    comments: [
      {
        id: "c-1",
        task_id: "t-1",
        user_id: "u-1",
        type: "internal",
        message: "Checked pressure sensor",
        created_at: "2026-11-30T08:30:00.000Z",
        updated_at: null,
        profiles: { email: "walter@standard.bio", display_name: "Walter" },
      },
    ],
  });

  const detail = await getTaskDetails(mock as never, principal, { taskId: "t-1" });
  assert.equal(detail.task.id, "t-1");
  assert.equal(detail.task.display_number, "1");
  assert.equal(detail.comments.length, 1);
  assert.equal(detail.comments[0].message, "Checked pressure sensor");

  await assert.rejects(
    () => getTaskDetails(mock as never, principal, { taskId: "t-blocked" }),
    /not found|not accessible/i
  );

  const changes = await listProjectChanges(mock as never, principal, {
    since: "2026-11-30T00:00:00.000Z",
  });
  assert.equal(changes.changes.length, 1);
  assert.equal(changes.changes[0].id, "t-1");
  assert.equal(changes.next_cursor, "2026-11-30T09:00:00.000Z");

  await assert.rejects(
    () => listProjectTasks(mock as never, principal, { projectId: "proj-blocked" }),
    /not found|not accessible/i
  );
});

test("handleMcpJsonRpcRequest exposes only the 4 read-only tools and dispatches tool calls", async () => {
  const principal: IntegrationPrincipal = {
    tokenId: "tok-1",
    userId: "u-1",
    email: "walter@standard.bio",
    role: "internal",
    clientType: "claude_mcp",
    scopes: ["read"],
    allowedProjectIds: null,
  };

  const mock = createMockSupabase({
    projects: [
      {
        id: "proj-1",
        name: "INT_SB_Workspace",
        description: null,
        is_shared: false,
        project_status: "active",
        mcp_enabled: true,
        deleted_at: null,
        created_at: "2026-01-01T00:00:00.000Z",
      },
    ],
    tasks: [
      makeTaskRow({
        id: "t-1",
        project_id: "proj-1",
        task_number: 1,
        title: "Commissioning check",
      }),
    ],
    comments: [],
  });

  const initRes = await handleMcpJsonRpcRequest(
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } },
    { supabase: mock as never, principal }
  );
  assert.equal(initRes.status, 200);
  assert.equal((initRes.body as { result: { serverInfo: { name: string } } }).result.serverInfo.name, "standard-bio-task-manager");

  const notifRes = await handleMcpJsonRpcRequest(
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { supabase: mock as never, principal }
  );
  assert.equal(notifRes.status, 202);

  const listToolsRes = await handleMcpJsonRpcRequest(
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    { supabase: mock as never, principal }
  );
  const tools = (listToolsRes.body as { result: { tools: Array<{ name: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } }> } }).result.tools;
  assert.deepEqual(
    tools.map((t) => t.name),
    ["list_projects", "list_tasks", "get_task", "list_changes"]
  );
  for (const tool of tools) {
    assert.equal(tool.annotations?.readOnlyHint, true);
    assert.equal(tool.annotations?.destructiveHint, false);
  }

  const callRes = await handleMcpJsonRpcRequest(
    {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "list_projects", arguments: {} },
    },
    { supabase: mock as never, principal }
  );
  const callResult = (callRes.body as { result: { isError?: boolean; structuredContent: { projects: Array<{ id: string }> } } }).result;
  assert.equal(callResult.isError, undefined);
  assert.equal(callResult.structuredContent.projects[0].id, "proj-1");

  const unknownTool = await handleMcpJsonRpcRequest(
    {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "delete_task", arguments: { task_id: "t-1" } },
    },
    { supabase: mock as never, principal }
  );
  assert.ok((unknownTool.body as { error?: { code: number } }).error);
});

test("B1: authenticateIntegrationToken rejects banned users (banned_until or app_metadata.access_denied)", async () => {
  const bannedUntilTok = generateIntegrationToken();
  const metaDeniedTok = generateIntegrationToken();

  const mock = createMockSupabase(
    {
      integration_tokens: [
        {
          id: "tok-banned-until",
          user_id: "u-banned-1",
          name: "Banned Staff 1",
          client_type: "claude_mcp",
          token_hash: bannedUntilTok.tokenHash,
          scopes: ["read"],
          allowed_project_ids: null,
          expires_at: null,
          revoked_at: null,
        },
        {
          id: "tok-meta-denied",
          user_id: "u-banned-2",
          name: "Banned Staff 2",
          client_type: "claude_mcp",
          token_hash: metaDeniedTok.tokenHash,
          scopes: ["read"],
          allowed_project_ids: null,
          expires_at: null,
          revoked_at: null,
        },
      ],
      profiles: [
        { id: "u-banned-1", email: "ex1@standard.bio", role: "internal" },
        { id: "u-banned-2", email: "ex2@standard.bio", role: "admin" },
      ],
    },
    {
      authUsers: {
        "u-banned-1": {
          id: "u-banned-1",
          email: "ex1@standard.bio",
          banned_until: "2126-01-01T00:00:00.000Z",
          app_metadata: {},
        },
        "u-banned-2": {
          id: "u-banned-2",
          email: "ex2@standard.bio",
          banned_until: null,
          app_metadata: { access_denied: true },
        },
      },
    }
  );

  const res1 = await authenticateIntegrationToken(mock as never, bannedUntilTok.rawToken, "read");
  assert.equal(res1.ok, false);
  if (!res1.ok) assert.equal(res1.status, 403);

  const res2 = await authenticateIntegrationToken(mock as never, metaDeniedTok.rawToken, "read");
  assert.equal(res2.ok, false);
  if (!res2.ok) assert.equal(res2.status, 403);
});

test("B1: listAccessibleProjects enforces mcp_enabled=true across all client_types and fails closed if mcp_enabled column is missing", async () => {
  const secondBrainPrincipal: IntegrationPrincipal = {
    tokenId: "tok-sb",
    userId: "u-1",
    email: "walter@standard.bio",
    role: "internal",
    clientType: "second_brain",
    scopes: ["read"],
    allowedProjectIds: null,
  };
  const apiPrincipal: IntegrationPrincipal = {
    ...secondBrainPrincipal,
    tokenId: "tok-api",
    clientType: "api",
  };

  const mock = createMockSupabase({
    projects: [
      {
        id: "p-enabled",
        name: "INT_SB_Workspace",
        description: null,
        is_shared: false,
        project_status: "active",
        mcp_enabled: true,
        deleted_at: null,
        created_at: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "p-client-disabled",
        name: "Client Project",
        description: null,
        is_shared: true,
        project_status: "active",
        mcp_enabled: false,
        deleted_at: null,
        created_at: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "p-internal-disabled",
        name: "Internal Unopted",
        description: null,
        is_shared: false,
        project_status: "active",
        mcp_enabled: false,
        deleted_at: null,
        created_at: "2026-01-01T00:00:00.000Z",
      },
    ],
  });

  const sbProjects = await listAccessibleProjects(mock as never, secondBrainPrincipal);
  assert.deepEqual(sbProjects.map((p) => p.id), ["p-enabled"]);

  const apiProjects = await listAccessibleProjects(mock as never, apiPrincipal);
  assert.deepEqual(apiProjects.map((p) => p.id), ["p-enabled"]);

  const missingColMock = createMockSupabase(
    {
      projects: [
        {
          id: "p-internal-no-col",
          name: "Internal No Col",
          description: null,
          is_shared: false,
          project_status: "active",
          deleted_at: null,
          created_at: "2026-01-01T00:00:00.000Z",
        },
      ],
    },
    { missingColumns: ["mcp_enabled"] }
  );

  const { clearSelectFallbackCache } = await import("../../supabase/schemaFallback");
  clearSelectFallbackCache();
  const missingColProjects = await listAccessibleProjects(
    missingColMock as never,
    { ...secondBrainPrincipal, clientType: "claude_mcp" }
  );
  clearSelectFallbackCache();
  assert.deepEqual(missingColProjects, []);
});

test("M1: listProjectChanges paginates ascending without dropping older changes or re-emitting boundary rows", async () => {
  const principal: IntegrationPrincipal = {
    tokenId: "tok-1",
    userId: "u-1",
    email: "walter@standard.bio",
    role: "internal",
    clientType: "claude_mcp",
    scopes: ["read"],
    allowedProjectIds: null,
  };

  const mock = createMockSupabase({
    projects: [
      {
        id: "proj-1",
        name: "INT_SB_Workspace",
        description: null,
        is_shared: false,
        project_status: "active",
        mcp_enabled: true,
        deleted_at: null,
        created_at: "2026-01-01T00:00:00.000Z",
      },
    ],
    tasks: [
      makeTaskRow({ id: "t-1", project_id: "proj-1", task_number: 1, updated_at: "2026-11-30T09:00:00.000Z" }),
      makeTaskRow({ id: "t-2", project_id: "proj-1", task_number: 2, updated_at: "2026-11-30T10:00:00.000Z" }),
      makeTaskRow({ id: "t-3", project_id: "proj-1", task_number: 3, updated_at: "2026-11-30T11:00:00.000Z" }),
    ],
  });

  const page1 = await listProjectChanges(mock as never, principal, {
    since: "2026-11-30T08:00:00.000Z",
    limit: 2,
  });
  assert.deepEqual(page1.changes.map((c) => c.id), ["t-1", "t-2"]);
  assert.equal(page1.next_cursor, "2026-11-30T10:00:00.000Z");

  const page2 = await listProjectChanges(mock as never, principal, {
    since: page1.next_cursor!,
    limit: 2,
  });
  assert.deepEqual(page2.changes.map((c) => c.id), ["t-3"]);
  assert.equal(page2.next_cursor, "2026-11-30T11:00:00.000Z");
});

test("M1: listProjectTasks validates a single project by id without scanning all projects", async () => {
  const principal: IntegrationPrincipal = {
    tokenId: "tok-1",
    userId: "u-1",
    email: "walter@standard.bio",
    role: "internal",
    clientType: "claude_mcp",
    scopes: ["read"],
    allowedProjectIds: null,
  };

  const mock = createMockSupabase({
    projects: [
      {
        id: "proj-1",
        name: "INT_SB_Workspace",
        description: null,
        is_shared: false,
        project_status: "active",
        mcp_enabled: true,
        deleted_at: null,
        created_at: "2026-01-01T00:00:00.000Z",
      },
    ],
    tasks: [makeTaskRow({ id: "t-1", project_id: "proj-1", task_number: 1 })],
  });

  await listProjectTasks(mock as never, principal, { projectId: "proj-1" });
  const projectQueries = mock.selectQueries.filter((q) => q.table === "projects");
  assert.equal(projectQueries.length, 1);
  assert.deepEqual(projectQueries[0].filters, [["id", "proj-1"]]);
});
