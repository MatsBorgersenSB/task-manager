import type { SupabaseClient } from "@supabase/supabase-js";
import type { IntegrationPrincipal } from "@/lib/integrations/auth";
import {
  serializeProject,
  serializeProjectTasks,
  serializeTaskNode,
  type IntegrationComment,
  type IntegrationProject,
  type IntegrationProjectRow,
  type IntegrationTask,
} from "@/lib/integrations/serializer";
import { selectWithColumnFallback } from "@/lib/supabase/schemaFallback";
import {
  rowToTask,
  TASK_SELECT_COLUMN_SETS,
  type TaskRow,
} from "@/lib/tasks/db-mapper";
import { resolveDisplayName } from "@/lib/tasks/userAttribution";

const PROJECT_SELECT_COLUMN_SETS = [
  "id, name, description, is_shared, created_at, client_name, project_owner, start_date, project_status, deleted_at, mcp_enabled",
  "id, name, description, is_shared, created_at, client_name, project_owner, start_date, project_status, deleted_at",
  "id, name, description, is_shared, created_at",
] as const;

const INTEGRATION_COMMENT_SELECT_COLUMN_SETS = [
  "id, task_id, user_id, type, message, created_at, updated_at, profiles:user_id (email, display_name)",
  "id, task_id, user_id, type, message, created_at, updated_at, profiles:user_id (email)",
  "id, task_id, user_id, type, message, created_at, profiles:user_id (email)",
] as const;

type RawCommentRow = {
  id: string;
  task_id: string;
  user_id: string;
  type: "client" | "internal";
  message: string;
  created_at: string;
  updated_at?: string | null;
  profiles?:
    | { email?: string | null; display_name?: string | null }
    | Array<{ email?: string | null; display_name?: string | null }>
    | null;
};

function isProjectEligibleForPrincipal(
  row: IntegrationProjectRow,
  principal: IntegrationPrincipal,
  hasMcpEnabledColumn: boolean
): boolean {
  if (row.deleted_at) return false;
  if (row.project_status && row.project_status !== "active") return false;

  if (
    principal.allowedProjectIds &&
    !principal.allowedProjectIds.includes(row.id)
  ) {
    return false;
  }

  // Fail closed across all integration token client types: explicit mcp_enabled = true is required.
  if (!hasMcpEnabledColumn) {
    return false;
  }

  return row.mcp_enabled === true;
}

export async function listAccessibleProjects(
  supabase: SupabaseClient,
  principal: IntegrationPrincipal
): Promise<IntegrationProject[]> {
  const { data, columnsUsed } = await selectWithColumnFallback(
    PROJECT_SELECT_COLUMN_SETS,
    (columns) =>
      supabase
        .from("projects")
        .select(columns)
        .order("name", { ascending: true })
  );

  const hasMcpEnabledColumn = columnsUsed.includes("mcp_enabled");
  const rows = (Array.isArray(data) ? data : []) as IntegrationProjectRow[];

  return rows
    .filter((row) =>
      isProjectEligibleForPrincipal(row, principal, hasMcpEnabledColumn)
    )
    .map(serializeProject);
}

async function assertAccessibleProject(
  supabase: SupabaseClient,
  principal: IntegrationPrincipal,
  projectId: string
): Promise<IntegrationProject> {
  const { data, columnsUsed } = await selectWithColumnFallback(
    PROJECT_SELECT_COLUMN_SETS,
    (columns) =>
      supabase
        .from("projects")
        .select(columns)
        .eq("id", projectId)
        .maybeSingle()
  );

  const hasMcpEnabledColumn = columnsUsed.includes("mcp_enabled");
  const row = data as IntegrationProjectRow | null;
  if (
    !row ||
    !isProjectEligibleForPrincipal(row, principal, hasMcpEnabledColumn)
  ) {
    throw new Error(
      "Project not found or not accessible for this integration token."
    );
  }
  return serializeProject(row);
}

async function fetchProjectTaskRows(
  supabase: SupabaseClient,
  projectId: string
): Promise<TaskRow[]> {
  const { data } = await selectWithColumnFallback(
    TASK_SELECT_COLUMN_SETS,
    (columns) =>
      supabase
        .from("tasks")
        .select(columns)
        .eq("project_id", projectId)
        .order("task_number", { ascending: true })
  );

  return (Array.isArray(data) ? data : []) as TaskRow[];
}

export async function listProjectTasks(
  supabase: SupabaseClient,
  principal: IntegrationPrincipal,
  params: {
    projectId: string;
    includeCompleted?: boolean;
    includeSubtasks?: boolean;
  }
): Promise<{
  project: IntegrationProject;
  summary: {
    total_main_tasks: number;
    open_main_tasks: number;
    completed_main_tasks: number;
    total_subtasks: number;
  };
  tasks: IntegrationTask[];
}> {
  if (!params.projectId?.trim()) {
    throw new Error("project_id is required.");
  }

  const project = await assertAccessibleProject(
    supabase,
    principal,
    params.projectId.trim()
  );
  const rows = await fetchProjectTaskRows(supabase, project.id);

  const serialized = serializeProjectTasks(rows, {
    includeCompleted: params.includeCompleted ?? true,
    includeSubtasks: params.includeSubtasks ?? true,
  });

  return {
    project,
    ...serialized,
  };
}

function mapComment(row: RawCommentRow): IntegrationComment {
  const profile = Array.isArray(row.profiles)
    ? row.profiles[0]
    : row.profiles;
  const email = profile?.email ?? null;
  return {
    id: row.id,
    task_id: row.task_id,
    type: row.type,
    message: row.message,
    created_at: row.created_at,
    updated_at: row.updated_at ?? null,
    author_email: email,
    author_name: email
      ? resolveDisplayName(email, profile?.display_name ?? null)
      : null,
  };
}

export async function getTaskDetails(
  supabase: SupabaseClient,
  principal: IntegrationPrincipal,
  params: { taskId: string }
): Promise<{
  project: IntegrationProject;
  task: IntegrationTask;
  comments: IntegrationComment[];
}> {
  const taskId = params.taskId?.trim();
  if (!taskId) {
    throw new Error("task_id is required.");
  }

  const { data } = await selectWithColumnFallback(
    TASK_SELECT_COLUMN_SETS,
    (columns) =>
      supabase.from("tasks").select(columns).eq("id", taskId).maybeSingle()
  );

  const taskRow = data as TaskRow | null;
  if (!taskRow || !taskRow.project_id) {
    throw new Error("Task not found or not accessible.");
  }

  const project = await assertAccessibleProject(
    supabase,
    principal,
    taskRow.project_id
  );

  const projectRows = await fetchProjectTaskRows(supabase, project.id);
  const allProjectTasks = projectRows.map((row) => rowToTask(row, "internal"));
  const target =
    allProjectTasks.find((t) => t._uuid === taskId) ??
    rowToTask(taskRow, "internal");

  const { data: commentData } = await selectWithColumnFallback(
    INTEGRATION_COMMENT_SELECT_COLUMN_SETS,
    (columns) =>
      supabase
        .from("comments")
        .select(columns)
        .eq("task_id", taskId)
        .order("created_at", { ascending: true })
  );

  const comments = ((Array.isArray(commentData) ? commentData : []) as RawCommentRow[]).map(
    mapComment
  );

  return {
    project,
    task: serializeTaskNode(target, allProjectTasks, { includeSubtasks: true }),
    comments,
  };
}

export async function listProjectChanges(
  supabase: SupabaseClient,
  principal: IntegrationPrincipal,
  params: {
    since: string;
    projectId?: string;
    limit?: number;
  }
): Promise<{
  since: string;
  count: number;
  next_cursor: string | null;
  changes: Array<IntegrationTask & { project_name: string }>;
}> {
  const sinceRaw = params.since?.trim();
  if (!sinceRaw) {
    throw new Error("since (ISO-8601 timestamp) is required.");
  }
  const parsedSince = Date.parse(sinceRaw);
  if (Number.isNaN(parsedSince)) {
    throw new Error("since must be a valid ISO-8601 timestamp.");
  }
  const sinceIso = new Date(parsedSince).toISOString();
  const limit = Math.min(Math.max(Number(params.limit) || 100, 1), 250);

  const accessibleProjects = await listAccessibleProjects(supabase, principal);
  const projectMap = new Map(accessibleProjects.map((p) => [p.id, p]));

  let targetProjectIds: string[];
  if (params.projectId?.trim()) {
    const requestedId = params.projectId.trim();
    if (!projectMap.has(requestedId)) {
      throw new Error(
        "Project not found or not accessible for this integration token."
      );
    }
    targetProjectIds = [requestedId];
  } else {
    targetProjectIds = accessibleProjects.map((p) => p.id);
  }

  if (targetProjectIds.length === 0) {
    return { since: sinceIso, count: 0, next_cursor: sinceIso, changes: [] };
  }

  const { data } = await selectWithColumnFallback(
    TASK_SELECT_COLUMN_SETS,
    (columns) =>
      supabase
        .from("tasks")
        .select(columns)
        .in("project_id", targetProjectIds)
        .gt("updated_at", sinceIso)
        .order("updated_at", { ascending: true })
        .order("id", { ascending: true })
        .limit(limit)
  );

  const changedRows = (Array.isArray(data) ? data : []) as TaskRow[];

  // Fetch full task lists only for affected projects so display_number stays exact
  const affectedProjectIds = Array.from(
    new Set(
      changedRows
        .map((r) => r.project_id)
        .filter((id): id is string => Boolean(id))
    )
  );

  const projectTasksByProject = new Map<string, ReturnType<typeof rowToTask>[]>();
  await Promise.all(
    affectedProjectIds.map(async (pid) => {
      const rows = await fetchProjectTaskRows(supabase, pid);
      projectTasksByProject.set(
        pid,
        rows.map((r) => rowToTask(r, "internal"))
      );
    })
  );

  const changes = changedRows.map((row) => {
    const pid = row.project_id ?? "";
    const allTasks = projectTasksByProject.get(pid) ?? [
      rowToTask(row, "internal"),
    ];
    const mapped =
      allTasks.find((t) => t._uuid === row.id) ?? rowToTask(row, "internal");
    const serialized = serializeTaskNode(mapped, allTasks, {
      includeSubtasks: false,
    });
    return {
      ...serialized,
      project_name: projectMap.get(pid)?.name ?? "",
    };
  });

  const nextCursor =
    changes
      .map((c) => c.updated_at)
      .filter((ts): ts is string => Boolean(ts))
      .sort()
      .at(-1) ?? sinceIso;

  return {
    since: sinceIso,
    count: changes.length,
    next_cursor: nextCursor,
    changes,
  };
}
