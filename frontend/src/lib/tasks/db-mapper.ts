import { CLIENT_WRITABLE_FIELDS } from "@/lib/tasks/labels";
import { parseTaskLinks } from "@/lib/tasks/taskLinks";
import { normalizeVisibilityScope } from "@/lib/tasks/visibility";
import type { Task, TaskLink, TaskPayload, TaskViewMode } from "@/lib/tasks/types";

/** Row shape returned by Supabase `tasks` table. */
export type TaskRow = {
  id: string;
  task_number: number;
  project_id: string | null;
  title: string;
  description: string | null;
  status: string | null;
  priority: string | null;
  assigned_to: string | null;
  responsible: string | null;
  created_by: string | null;
  created_at: string;
  updated_by: string | null;
  updated_at: string | null;
  registration_date: string | null;
  risk: string | null;
  risk_comment: string | null;
  date_due: string | null;
  intervention_date: string | null;
  intervention_hours: number | null;
  date_completed: string | null;
  sb_status: string | null;
  sb_priority: string | null;
  sb_owner: string | null;
  sb_note: string | null;
  response_sb: string | null;
  area_name: string | null;
  area_code: string | null;
  visibility_scope: string | null;
  parent_task_id: string | null;
  is_milestone?: boolean | null;
  is_critical?: boolean | null;
  template_notes?: string | null;
  links?: unknown;
  acknowledged_by?: string | null;
  acknowledged_at?: string | null;
  creator?: { email: string; role: string } | null;
  bucket_id?: string | null;
  board_label_ids?: string[] | null;
  execution_rank?: number | null;
};

const UI_TO_COLUMN: Record<string, keyof TaskRow> = {
  Issue: "title",
  "CE Comments": "description",
  status: "status",
  Priority: "priority",
  Responsible: "responsible",
  "Registration Date": "registration_date",
  Risk: "risk",
  "Risk Comment": "risk_comment",
  "Date Due": "date_due",
  "Intervention Date": "intervention_date",
  "Date Completed": "date_completed",
  "SB Status": "sb_status",
  "SB Priority": "sb_priority",
  "SB Owner": "sb_owner",
  "SB Note": "sb_note",
  "Response or Action taken by SB": "response_sb",
  areaName: "area_name",
  areaCode: "area_code",
};

/** Columns added in migrations 031–032; may be absent on older databases. */
export const INTERVENTION_TASK_COLUMNS = [
  "intervention_date",
  "intervention_hours",
] as const satisfies readonly (keyof TaskRow)[];

/** Optional task columns that may be absent before later migrations are applied. */
export const OPTIONAL_TASK_WRITE_COLUMNS = [
  ...INTERVENTION_TASK_COLUMNS,
  "links",
  "parent_task_id",
  "is_milestone",
  "is_critical",
  "template_notes",
  "acknowledged_by",
  "acknowledged_at",
  "visibility_scope",
  "bucket_id",
  "board_label_ids",
  "execution_rank",
] as const;

/** Explicit task select without optional migration columns (fallback when select("*") fails). */
export const TASK_SELECT_BASE =
  "id, task_number, project_id, title, description, status, priority, assigned_to, responsible, created_by, created_at, updated_by, updated_at, registration_date, risk, risk_comment, date_due, date_completed, sb_status, sb_priority, sb_owner, sb_note, response_sb, area_name, area_code";

export const TASK_SELECT_COLUMN_SETS = ["*", TASK_SELECT_BASE] as const;

/** Client-safe column projections — omits SB-internal fields at the PostgREST query layer. */
export const CLIENT_TASK_SELECT_FULL =
  "id, task_number, project_id, title, description, status, assigned_to, responsible, created_by, created_at, updated_by, updated_at, date_due, intervention_date, intervention_hours, date_completed, area_name, area_code, visibility_scope, parent_task_id, is_milestone, is_critical, links, acknowledged_by, acknowledged_at, bucket_id, board_label_ids";

export const CLIENT_TASK_SELECT_WITHOUT_BOARD =
  "id, task_number, project_id, title, description, status, assigned_to, responsible, created_by, created_at, updated_by, updated_at, date_due, intervention_date, intervention_hours, date_completed, area_name, area_code, visibility_scope, parent_task_id, is_milestone, is_critical, links, acknowledged_by, acknowledged_at";

export const CLIENT_TASK_SELECT_BASE =
  "id, task_number, project_id, title, description, status, assigned_to, responsible, created_by, created_at, updated_by, updated_at, date_due, date_completed, area_name, area_code, visibility_scope";

export const CLIENT_TASK_SELECT_COLUMN_SETS = [
  CLIENT_TASK_SELECT_FULL,
  CLIENT_TASK_SELECT_WITHOUT_BOARD,
  CLIENT_TASK_SELECT_BASE,
] as const;

/** Fields hidden from client task views (table still uses CLIENT_VISIBLE_FIELDS). */
const CLIENT_HIDDEN_FROM_VIEW = new Set([
  "Priority",
  "Response or Action taken by SB",
  "Risk",
  "Risk Comment",
  "SB Status",
  "SB Priority",
  "SB Owner",
  "SB Note",
  "Registration Date",
  "Visibility",
]);

function emptyToNull(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function formatDate(value: string | null | undefined): string | null {
  if (!value) return null;
  return value.slice(0, 10);
}

function normalizeExecutionRank(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function rowToTask(row: TaskRow, mode: TaskViewMode): Task {
  const task: Task = {
    id: row.task_number,
    _uuid: row.id,
    Issue: row.title,
    "Registration Date": formatDate(row.registration_date),
    status: row.status,
    Priority: row.priority,
    Responsible: row.responsible,
    "CE Comments": row.description,
    "Response or Action taken by SB": row.response_sb,
    "SB Note": row.sb_note,
    "Date Due": formatDate(row.date_due),
    "Intervention Date": formatDate(row.intervention_date),
    intervention_date: formatDate(row.intervention_date),
    intervention_hours: row.intervention_hours,
    "Date Completed": formatDate(row.date_completed),
    "SB Status": row.sb_status,
    "SB Priority": row.sb_priority,
    Risk: row.risk,
    "Risk Comment": row.risk_comment,
    "SB Owner": row.sb_owner,
    areaName: row.area_name,
    areaCode: row.area_code,
    visibility_scope: normalizeVisibilityScope(row.visibility_scope),
    parent_task_id: row.parent_task_id ?? null,
    is_milestone: Boolean(row.is_milestone),
    is_critical: Boolean(row.is_critical),
    template_notes: row.template_notes ?? null,
    project_id: row.project_id ?? null,
    _createdByRole: row.creator?.role ?? null,
    _createdByEmail: row.creator?.email ?? null,
    _createdAt: row.created_at,
    _updatedAt: row.updated_at,
    _updatedBy: row.updated_by,
    acknowledged_by: row.acknowledged_by ?? null,
    acknowledged_at: row.acknowledged_at ?? null,
    bucket_id: row.bucket_id ?? null,
    board_label_ids: Array.isArray(row.board_label_ids)
      ? row.board_label_ids
      : [],
    ...(mode === "internal"
      ? { execution_rank: normalizeExecutionRank(row.execution_rank) }
      : {}),
  };

  task.links = parseTaskLinks(row.links);

  if (mode === "client") {
    for (const key of CLIENT_HIDDEN_FROM_VIEW) {
      delete task[key as keyof Task];
    }
    delete task.visibility_scope;
    delete task.template_notes;
  }

  return task;
}

export function payloadToRow(
  payload: TaskPayload,
  mode: TaskViewMode
): Partial<TaskRow> {
  const row: Partial<TaskRow> = {};

  for (const [uiKey, column] of Object.entries(UI_TO_COLUMN)) {
    if (!(uiKey in payload)) continue;
    if (mode === "client" && !CLIENT_WRITABLE_FIELDS.has(uiKey)) continue;

    const raw = payload[uiKey as keyof TaskPayload];
    if (typeof raw !== "string") continue;

    (row as Record<string, string | null>)[column] = emptyToNull(raw);
  }

  if (mode !== "client" && "visibility_scope" in payload) {
    row.visibility_scope = normalizeVisibilityScope(payload.visibility_scope);
  }

  if (mode === "internal" && payload.links !== undefined) {
    row.links = payload.links as TaskLink[];
  }

  if (
    (mode !== "client" || CLIENT_WRITABLE_FIELDS.has("Intervention Duration")) &&
    payload.intervention_hours !== undefined &&
    payload.intervention_hours !== null
  ) {
    row.intervention_hours = payload.intervention_hours;
  }

  if (mode !== "client" && "parent_task_id" in payload) {
    row.parent_task_id = payload.parent_task_id ?? null;
  }

  if (mode !== "client" && "project_id" in payload && payload.project_id) {
    row.project_id = payload.project_id;
  }

  if (mode !== "client" && "bucket_id" in payload) {
    row.bucket_id = payload.bucket_id ?? null;
  }

  if (mode !== "client" && "board_label_ids" in payload) {
    row.board_label_ids = Array.isArray(payload.board_label_ids)
      ? payload.board_label_ids
      : [];
  }

  if (mode !== "client" && "execution_rank" in payload) {
    row.execution_rank =
      payload.execution_rank == null ? null : Number(payload.execution_rank);
  }

  return row;
}

export function stripInterventionFieldsFromRow<T extends Partial<TaskRow>>(
  row: T
): T {
  return stripOptionalTaskFieldsFromRow(row, INTERVENTION_TASK_COLUMNS);
}

export function stripOptionalTaskFieldsFromRow<T extends Partial<TaskRow>>(
  row: T,
  keys: readonly string[]
): T {
  const next = { ...row } as T;
  for (const key of keys) {
    delete next[key as keyof T];
  }
  return next;
}

export function isMissingInterventionColumnError(
  error: { message?: string; code?: string } | null
): boolean {
  const message = (error?.message ?? "").toLowerCase();
  return (
    message.includes("intervention_date") ||
    message.includes("intervention_hours") ||
    (message.includes("could not find") && message.includes("intervention"))
  );
}

export function isMissingTaskColumnError(
  error: { message?: string; code?: string } | null,
  column?: string
): boolean {
  const message = (error?.message ?? "").toLowerCase();
  if (column) {
    return (
      message.includes(column) &&
      (message.includes("does not exist") || message.includes("could not find"))
    );
  }
  return OPTIONAL_TASK_WRITE_COLUMNS.some((name) => message.includes(name));
}

export function supabaseErrorMessage(
  error: { message?: string } | null
): string {
  return error?.message ?? "Request failed";
}
