import type { SupabaseClient } from "@supabase/supabase-js";
import type { TaskRow } from "@/lib/tasks/db-mapper";
import type { TaskViewMode } from "@/lib/tasks/types";

/** Client-safe Postgres view (migration 066) omitting all SB-internal columns. */
export const CLIENT_TASKS_RELATION = "client_tasks" as const;

/** Exact 10 DB columns writable via `client_create_task` / `client_update_task` RPCs. */
export const CLIENT_WRITABLE_DB_COLUMNS = new Set<string>([
  "title",
  "description",
  "status",
  "responsible",
  "date_due",
  "intervention_date",
  "intervention_hours",
  "date_completed",
  "area_name",
  "area_code",
]);

type PostgrestLikeError = { message?: string; code?: string } | null | undefined;

export function selectTaskRelationForMode(mode: TaskViewMode): "client_tasks" | "tasks" {
  return mode === "client" ? CLIENT_TASKS_RELATION : "tasks";
}

/**
 * True when migration 066 (`client_tasks` view or `client_*_task` RPCs) has not
 * yet been applied to the connected Supabase database.
 */
export function isMissingClientBoundaryError(error: PostgrestLikeError): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  const msg = (error.message ?? "").toLowerCase();
  if (code === "PGRST202" || code === "PGRST205" || code === "42P01" || code === "42883") {
    return true;
  }
  return (
    msg.includes("could not find the function") ||
    msg.includes("could not find the table") ||
    (msg.includes("relation") && msg.includes("does not exist")) ||
    (msg.includes("schema cache") &&
      (msg.includes("client_tasks") ||
        msg.includes("client_create_task") ||
        msg.includes("client_update_task") ||
        msg.includes("client_acknowledge_task")))
  );
}

/** Strips every key outside the 10 client-writable DB columns before calling client RPCs. */
export function extractClientWritablePayload(
  row: Record<string, unknown>
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (!CLIENT_WRITABLE_DB_COLUMNS.has(key)) continue;
    if (value === undefined) continue;
    payload[key] = value;
  }
  return payload;
}

export type ClientRpcResult =
  | { supported: true; data: TaskRow }
  | { supported: false };

export async function clientCreateTaskRpc(
  supabase: SupabaseClient,
  projectId: string,
  row: Record<string, unknown>
): Promise<ClientRpcResult> {
  const payload = extractClientWritablePayload(row);
  const { data, error } = await supabase.rpc("client_create_task", {
    p_project_id: projectId,
    p_payload: payload,
  });

  if (error) {
    if (isMissingClientBoundaryError(error)) {
      return { supported: false };
    }
    throw new Error(error.message || "Failed to create task.");
  }

  return { supported: true, data: data as TaskRow };
}

export async function clientUpdateTaskRpc(
  supabase: SupabaseClient,
  taskUuid: string,
  row: Record<string, unknown>
): Promise<ClientRpcResult> {
  const payload = extractClientWritablePayload(row);
  const { data, error } = await supabase.rpc("client_update_task", {
    p_task_id: taskUuid,
    p_payload: payload,
  });

  if (error) {
    if (isMissingClientBoundaryError(error)) {
      return { supported: false };
    }
    throw new Error(error.message || "Failed to update task.");
  }

  return { supported: true, data: data as TaskRow };
}

export async function clientAcknowledgeTaskRpc(
  supabase: SupabaseClient,
  taskUuid: string
): Promise<ClientRpcResult> {
  const { data, error } = await supabase.rpc("client_acknowledge_task", {
    p_task_id: taskUuid,
  });

  if (error) {
    if (isMissingClientBoundaryError(error)) {
      return { supported: false };
    }
    throw new Error(error.message || "Failed to acknowledge task.");
  }

  return { supported: true, data: data as TaskRow };
}
