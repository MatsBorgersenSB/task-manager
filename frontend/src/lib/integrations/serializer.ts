import { rowToTask, type TaskRow } from "@/lib/tasks/db-mapper";
import { parseSbOwners } from "@/lib/tasks/sbOwners";
import {
  getMainTasksInOrder,
  getSubtasksForParent,
  isSubtaskComplete,
  taskDisplayId,
} from "@/lib/tasks/subtasks";
import type { Task, TaskLink } from "@/lib/tasks/types";
import {
  isClientVisibleTask,
  normalizeVisibilityScope,
  type VisibilityScope,
} from "@/lib/tasks/visibility";

export type CanonicalPriority = "Low" | "Medium" | "High" | "Critical";
export type CanonicalSbPriority = "Low" | "Medium" | "High" | "Urgent";

export type IntegrationProject = {
  id: string;
  name: string;
  description: string | null;
  status: string;
  sharing: "shared_with_client" | "internal_only";
  is_shared: boolean;
  client_name: string | null;
  project_owner: string | null;
  start_date: string | null;
  mcp_enabled: boolean;
  created_at: string;
};

export type IntegrationTask = {
  id: string;
  display_number: string;
  task_number: number;
  project_id: string | null;
  parent_task_id: string | null;
  created_at: string | null;
  updated_at: string | null;
  sequence: number | null;
  area_code: string | null;
  area_name: string | null;
  issue: string;
  client_status: string | null;
  is_completed: boolean;
  priority: CanonicalPriority | null;
  from_date: string | null;
  to_date: string | null;
  date_completed: string | null;
  effort_hours: number | null;
  responsible: string | null;
  action_comment: string | null;
  client_comment: string | null;
  sb_status: string | null;
  sb_priority: CanonicalSbPriority | null;
  visibility_scope: VisibilityScope;
  is_client_visible: boolean;
  client_visibility_warning: string | null;
  sb_owners: string[];
  risk: string | null;
  risk_comment: string | null;
  sb_note: string | null;
  is_milestone: boolean;
  is_critical: boolean;
  links: TaskLink[];
  subtasks: IntegrationTask[];
};

export type IntegrationComment = {
  id: string;
  task_id: string;
  type: "client" | "internal";
  message: string;
  created_at: string;
  updated_at: string | null;
  author_name: string | null;
  author_email: string | null;
};

export type IntegrationProjectRow = {
  id: string;
  name: string;
  description?: string | null;
  is_shared: boolean;
  created_at: string;
  client_name?: string | null;
  project_owner?: string | null;
  start_date?: string | null;
  project_status?: string | null;
  deleted_at?: string | null;
  mcp_enabled?: boolean | null;
};

const CLIENT_VISIBILITY_WARNING =
  "This task is visible to external clients (visibility_scope = internal_client). Confirm before modifying client-facing fields.";

export function normalizeIntegrationDate(
  value: string | null | undefined
): string | null {
  if (!value) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  const isoMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

export function normalizeIntegrationPriority(
  value: string | null | undefined
): CanonicalPriority | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === "critical") return "Critical";
  if (normalized === "high") return "High";
  if (normalized === "medium" || normalized === "med") return "Medium";
  if (normalized === "low") return "Low";
  return null;
}

export function normalizeIntegrationSbPriority(
  value: string | null | undefined
): CanonicalSbPriority | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === "urgent") return "Urgent";
  if (normalized === "high") return "High";
  if (normalized === "medium" || normalized === "med") return "Medium";
  if (normalized === "low") return "Low";
  return null;
}

export function serializeProject(row: IntegrationProjectRow): IntegrationProject {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? null,
    status: row.project_status ?? "active",
    sharing: row.is_shared ? "shared_with_client" : "internal_only",
    is_shared: Boolean(row.is_shared),
    client_name: row.client_name ?? null,
    project_owner: row.project_owner ?? null,
    start_date: normalizeIntegrationDate(row.start_date),
    mcp_enabled: Boolean(row.mcp_enabled),
    created_at: row.created_at,
  };
}

export function serializeTaskNode(
  task: Task,
  allProjectTasks: Task[],
  options: { includeSubtasks: boolean; visited?: Set<string> }
): IntegrationTask {
  const visited = options.visited ?? new Set<string>();
  visited.add(task._uuid);

  const visibility = normalizeVisibilityScope(task.visibility_scope);
  const clientVisible = isClientVisibleTask(visibility);
  const subtasks = options.includeSubtasks
    ? getSubtasksForParent(allProjectTasks, task._uuid)
        .filter((child) => !visited.has(child._uuid))
        .map((child) =>
          serializeTaskNode(child, allProjectTasks, {
            includeSubtasks: true,
            visited: new Set(visited),
          })
        )
    : [];

  return {
    id: task._uuid,
    display_number: taskDisplayId(task, allProjectTasks),
    task_number: task.id,
    project_id: task.project_id ?? null,
    parent_task_id: task.parent_task_id ?? null,
    created_at: task._createdAt ?? null,
    updated_at: task._updatedAt ?? null,
    sequence: task.execution_rank ?? null,
    area_code: task.areaCode ?? null,
    area_name: task.areaName ?? null,
    issue: task.Issue ?? "",
    client_status: task.status ?? null,
    is_completed: isSubtaskComplete(task),
    priority: normalizeIntegrationPriority(task.Priority),
    from_date: normalizeIntegrationDate(
      task.intervention_date ?? task["Intervention Date"]
    ),
    to_date: normalizeIntegrationDate(task["Date Due"]),
    date_completed: normalizeIntegrationDate(task["Date Completed"]),
    effort_hours:
      typeof task.intervention_hours === "number"
        ? task.intervention_hours
        : null,
    responsible: task.Responsible ?? null,
    action_comment: task["Response or Action taken by SB"] ?? null,
    client_comment: task["CE Comments"] ?? null,
    sb_status: task["SB Status"] ?? null,
    sb_priority: normalizeIntegrationSbPriority(task["SB Priority"]),
    visibility_scope: visibility,
    is_client_visible: clientVisible,
    client_visibility_warning: clientVisible ? CLIENT_VISIBILITY_WARNING : null,
    sb_owners: parseSbOwners(task["SB Owner"]),
    risk: task.Risk ?? null,
    risk_comment: task["Risk Comment"] ?? null,
    sb_note: task["SB Note"] ?? null,
    is_milestone: Boolean(task.is_milestone),
    is_critical: Boolean(task.is_critical),
    links: Array.isArray(task.links) ? task.links : [],
    subtasks,
  };
}

export function serializeProjectTasks(
  rows: TaskRow[],
  options: { includeCompleted: boolean; includeSubtasks: boolean }
): {
  summary: {
    total_main_tasks: number;
    open_main_tasks: number;
    completed_main_tasks: number;
    total_subtasks: number;
  };
  tasks: IntegrationTask[];
} {
  const allTasks = rows.map((row) => rowToTask(row, "internal"));
  const mainTasks = getMainTasksInOrder(allTasks);

  let openMainCount = 0;
  let completedMainCount = 0;
  for (const main of mainTasks) {
    if (isSubtaskComplete(main)) completedMainCount += 1;
    else openMainCount += 1;
  }

  const totalSubtasks = allTasks.filter((t) => Boolean(t.parent_task_id)).length;

  // Filter main tasks AFTER loading allTasks so taskDisplayId keeps exact WBS numbers (1, 2, 5, 7 ... 33).
  const selectedMains = options.includeCompleted
    ? mainTasks
    : mainTasks.filter((t) => !isSubtaskComplete(t));

  const tasks = selectedMains.map((main) =>
    serializeTaskNode(main, allTasks, {
      includeSubtasks: options.includeSubtasks,
    })
  );

  return {
    summary: {
      total_main_tasks: mainTasks.length,
      open_main_tasks: openMainCount,
      completed_main_tasks: completedMainCount,
      total_subtasks: totalSubtasks,
    },
    tasks,
  };
}
