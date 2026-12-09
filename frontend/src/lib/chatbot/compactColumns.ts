import type { TaskViewMode } from "@/lib/tasks/types";
import { isClientVisibleTask } from "@/lib/tasks/visibility";

/** Column sets for compact task queries in `/api/chat` (internal mode), ordered from newest schema to base schema. */
export const COMPACT_TASK_SELECT_FULL =
  "id, task_number, title, status, priority, sb_status, sb_priority, sb_owner, responsible, date_due, date_completed, area_name, area_code, project_id, parent_task_id, is_milestone, is_critical, board_label_ids, visibility_scope";

export const COMPACT_TASK_SELECT_WITHOUT_BOARD =
  "id, task_number, title, status, priority, sb_status, sb_priority, sb_owner, responsible, date_due, date_completed, area_name, area_code, project_id, parent_task_id, is_milestone, is_critical, visibility_scope";

export const COMPACT_TASK_SELECT_BASE =
  "id, task_number, title, status, priority, sb_status, sb_priority, sb_owner, responsible, date_due, date_completed, area_name, area_code, project_id";

export const COMPACT_TASK_SELECT_COLUMN_SETS = [
  COMPACT_TASK_SELECT_FULL,
  COMPACT_TASK_SELECT_WITHOUT_BOARD,
  COMPACT_TASK_SELECT_BASE,
] as const;

/** Client-safe compact column sets — omits SB-internal fields at the PostgREST query layer. */
export const CLIENT_COMPACT_TASK_SELECT_FULL =
  "id, task_number, title, status, responsible, date_due, date_completed, area_name, area_code, project_id, parent_task_id, is_milestone, is_critical, board_label_ids, visibility_scope";

export const CLIENT_COMPACT_TASK_SELECT_WITHOUT_BOARD =
  "id, task_number, title, status, responsible, date_due, date_completed, area_name, area_code, project_id, parent_task_id, is_milestone, is_critical, visibility_scope";

export const CLIENT_COMPACT_TASK_SELECT_BASE =
  "id, task_number, title, status, responsible, date_due, date_completed, area_name, area_code, project_id, visibility_scope";

export const CLIENT_COMPACT_TASK_SELECT_COLUMN_SETS = [
  CLIENT_COMPACT_TASK_SELECT_FULL,
  CLIENT_COMPACT_TASK_SELECT_WITHOUT_BOARD,
  CLIENT_COMPACT_TASK_SELECT_BASE,
] as const;

export function compactTaskSelectColumnSets(
  mode: TaskViewMode
): readonly string[] {
  return mode === "client"
    ? CLIENT_COMPACT_TASK_SELECT_COLUMN_SETS
    : COMPACT_TASK_SELECT_COLUMN_SETS;
}

export function filterClientVisibleCompactRows<
  T extends { visibility_scope?: string | null },
>(rows: readonly T[], mode: TaskViewMode): T[] {
  if (mode !== "client") return [...rows];
  // Fail closed when visibility_scope was omitted from the query (undefined); allow legacy explicit null.
  return rows.filter(
    (row) =>
      row.visibility_scope !== undefined &&
      isClientVisibleTask(row.visibility_scope)
  );
}
