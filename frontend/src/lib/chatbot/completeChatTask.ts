import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CLIENT_COMPACT_TASK_SELECT_BASE,
  COMPACT_TASK_SELECT_BASE,
} from "@/lib/chatbot/compactColumns";
import {
  CLIENT_TASKS_RELATION,
  clientUpdateTaskRpc,
  isMissingClientBoundaryError,
} from "@/lib/tasks/clientBoundary";
import type { TaskViewMode } from "@/lib/tasks/types";
import { isClientVisibleTask } from "@/lib/tasks/visibility";
import {
  toCompactTaskHeader,
  type CompactTaskInput,
  type TaskCompactHeader,
} from "@/types/task-compact";

export type CompleteChatTaskParams = {
  supabase: SupabaseClient;
  taskId: number;
  projectId: string | null;
  mode: TaskViewMode;
  today: string;
  actorEmail: string | null;
};

/**
 * Marks a single task Complete in `/api/chat`.
 * - Requires an explicit `projectId` so per-project `task_number` updates cannot mutate across projects.
 * - In client mode, prefers migration 066 (`client_tasks` lookup + `client_update_task` RPC),
 *   falling back cleanly to a single scoped `tasks` UPDATE on pre-066 databases.
 * - Never wraps writes inside `selectWithColumnFallback`.
 */
export async function completeChatTask(
  params: CompleteChatTaskParams
): Promise<TaskCompactHeader | null> {
  const { supabase, taskId, projectId, mode, today, actorEmail } = params;
  const trimmedProjectId = projectId?.trim();
  if (!trimmedProjectId) {
    return null;
  }

  try {
    if (
      mode === "client" &&
      typeof (supabase as unknown as { rpc?: unknown }).rpc === "function"
    ) {
      const lookup = await supabase
        .from(CLIENT_TASKS_RELATION)
        .select("id")
        .eq("task_number", taskId)
        .eq("project_id", trimmedProjectId)
        .limit(1)
        .maybeSingle();

      if (!lookup.error) {
        const targetId = (lookup.data as { id?: string } | null)?.id;
        if (!targetId) {
          return null;
        }
        const rpcRes = await clientUpdateTaskRpc(supabase, targetId, {
          status: "Complete",
          date_completed: today,
        });
        if (rpcRes.supported) {
          const row = rpcRes.data as CompactTaskInput & {
            visibility_scope?: string | null;
          };
          if (
            row.visibility_scope === undefined ||
            !isClientVisibleTask(row.visibility_scope)
          ) {
            return null;
          }
          return toCompactTaskHeader(row, { mode });
        }
      } else if (!isMissingClientBoundaryError(lookup.error)) {
        console.error("[/api/chat] completeChatTask client_tasks lookup failed:", lookup.error);
        return null;
      }
    }

    const returnColumns =
      mode === "client"
        ? CLIENT_COMPACT_TASK_SELECT_BASE
        : `${COMPACT_TASK_SELECT_BASE}, visibility_scope`;

    let query = supabase
      .from("tasks")
      .update({
        status: "Complete",
        date_completed: today,
        updated_at: new Date().toISOString(),
        updated_by: actorEmail,
      })
      .eq("task_number", taskId)
      .eq("project_id", trimmedProjectId);

    if (mode === "client") {
      query = query.eq("visibility_scope", "internal_client");
    }

    const { data, error } = await query
      .select(returnColumns)
      .limit(1)
      .maybeSingle();

    if (error || !data || typeof data !== "object") {
      if (error) {
        console.error("[/api/chat] completeChatTask failed:", error);
      }
      return null;
    }

    const row = data as CompactTaskInput & { visibility_scope?: string | null };
    if (
      mode === "client" &&
      (row.visibility_scope === undefined ||
        !isClientVisibleTask(row.visibility_scope))
    ) {
      return null;
    }

    return toCompactTaskHeader(row, { mode });
  } catch (err) {
    console.error("[/api/chat] completeChatTask error:", err);
    return null;
  }
}
