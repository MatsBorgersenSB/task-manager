import { createClient } from "@/lib/supabase/client";
import {
  CLIENT_TASKS_RELATION,
  clientAcknowledgeTaskRpc,
  clientCreateTaskRpc,
  clientUpdateTaskRpc,
  isMissingClientBoundaryError,
} from "@/lib/tasks/clientBoundary";
import { fieldLabel } from "@/lib/tasks/labels";
import {
  getTaskActorEmailFallback,
} from "@/lib/tasks/actorEmail";
import {
  CLIENT_TASK_SELECT_COLUMN_SETS,
  OPTIONAL_TASK_WRITE_COLUMNS,
  payloadToRow,
  rowToTask,
  supabaseErrorMessage,
  TASK_SELECT_COLUMN_SETS,
  type TaskRow,
} from "@/lib/tasks/db-mapper";
import {
  isMissingColumnError,
  isSchemaFeatureMarkedMissing,
  markSchemaFeatureMissing,
  selectWithColumnFallback,
  writeWithOptionalColumnFallback,
} from "@/lib/supabase/schemaFallback";
import { PROFILE_DISPLAY_NAME_FEATURE } from "@/lib/tasks/userAttribution";
import { isClientVisibleTask } from "@/lib/tasks/visibility";
import { logTaskEvent } from "@/lib/tasks/activityLogging";
import { sanitizeTaskForExternal } from "@/lib/tasks/taskLinks";
import type { AppUser, Task, TaskPayload, TaskViewMode } from "@/lib/tasks/types";

/** Remap the two-level hierarchy trigger to a migration instruction. */
function hierarchyDatabaseError(err: unknown): Error {
  const message = err instanceof Error ? err.message : String(err);
  if (
    /maximum hierarchy depth is 2|only be attached to main tasks|cannot become a subtask/i.test(
      message
    )
  ) {
    return new Error(
      "Nested subtasks are not enabled in the database yet. Apply migration 058_nested_task_hierarchy.sql in Supabase, then try again."
    );
  }
  return err instanceof Error ? err : new Error(message);
}

function emailFromAuthUser(user: {
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
  identities?: { identity_data?: Record<string, unknown> | null }[] | null;
} | null | undefined): string {
  if (!user) return "";
  const direct = user.email?.trim() || "";
  if (direct) return direct;
  const meta = user.user_metadata?.email;
  if (typeof meta === "string" && meta.trim()) return meta.trim();
  for (const identity of user.identities ?? []) {
    const identityEmail = identity.identity_data?.email;
    if (typeof identityEmail === "string" && identityEmail.trim()) {
      return identityEmail.trim();
    }
  }
  return "";
}

async function resolveActorEmail(
  supabase: ReturnType<typeof createClient>
): Promise<string | null> {
  // Prefer getSession() — local cookie/JWT, no Auth network round-trip.
  const {
    data: { session },
  } = await supabase.auth.getSession();
  let email = emailFromAuthUser(session?.user);
  let userId = session?.user?.id ?? null;

  if (!email || !userId) {
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (error) {
      console.warn("[resolveActorEmail] getUser:", error.message);
    }
    email = email || emailFromAuthUser(user);
    userId = userId || user?.id || null;
  }

  if (!email && userId) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("email")
      .eq("id", userId)
      .maybeSingle();
    email = profile?.email?.trim() || "";
  }

  if (!email) {
    email = getTaskActorEmailFallback() || "";
  }

  return email || null;
}

async function auditFields(
  supabase: ReturnType<typeof createClient>
): Promise<{ updated_by: string; updated_at: string }> {
  const email = await resolveActorEmail(supabase);
  if (!email) {
    throw new Error("You must be signed in to save tasks.");
  }
  return {
    updated_by: email,
    updated_at: new Date().toISOString(),
  };
}

export async function fetchTasks(
  mode: TaskViewMode,
  projectId?: string | null
): Promise<Task[]> {
  const supabase = createClient();
  const columnSets =
    mode === "client" ? CLIENT_TASK_SELECT_COLUMN_SETS : TASK_SELECT_COLUMN_SETS;

  const queryRelation = async (relation: "client_tasks" | "tasks") =>
    selectWithColumnFallback(columnSets, (columns) => {
      let query = supabase
        .from(relation)
        .select(columns)
        .order("task_number", { ascending: true });
      if (projectId) {
        query = query.eq("project_id", projectId);
      }
      return query;
    });

  let data: unknown;
  if (mode === "client") {
    try {
      ({ data } = await queryRelation(CLIENT_TASKS_RELATION));
    } catch (err) {
      if (!isMissingClientBoundaryError(err as { message?: string; code?: string })) {
        throw err;
      }
      ({ data } = await queryRelation("tasks"));
    }
  } else {
    ({ data } = await queryRelation("tasks"));
  }

  let rows = (data ?? []) as TaskRow[];

  if (mode === "client") {
    rows = rows.filter(
      (row) =>
        row.visibility_scope !== undefined &&
        isClientVisibleTask(row.visibility_scope)
    );
  }

  return rows.map((row) => {
    const task = rowToTask(row, mode);
    return mode === "internal" ? task : sanitizeTaskForExternal(task);
  });
}

/** Assign tasks missing project_id to the default project (internal maintenance). */
export async function repairOrphanTasks(defaultProjectId: string): Promise<number> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("tasks")
    .select("id")
    .is("project_id", null);

  if (error) {
    throw new Error(supabaseErrorMessage(error));
  }

  const orphanIds = ((data ?? []) as { id: string }[]).map((row) => row.id);
  if (orphanIds.length === 0) {
    return 0;
  }

  const { error: updateError } = await supabase
    .from("tasks")
    .update({
      project_id: defaultProjectId,
      ...(await auditFields(supabase)),
    })
    .in("id", orphanIds);

  if (updateError) {
    throw new Error(supabaseErrorMessage(updateError));
  }

  return orphanIds.length;
}

type TaskWriteRow = Partial<TaskRow> & {
  updated_by?: string;
  updated_at?: string;
  title?: string;
};

async function insertTaskRow(
  supabase: ReturnType<typeof createClient>,
  row: TaskWriteRow
) {
  return supabase.from("tasks").insert(row).select("*").single();
}

async function updateTaskRow(
  supabase: ReturnType<typeof createClient>,
  taskUuid: string,
  row: TaskWriteRow
) {
  return supabase.from("tasks").update(row).eq("id", taskUuid).select("*").single();
}

async function updateTaskRowsBulk(
  supabase: ReturnType<typeof createClient>,
  taskIds: string[],
  row: TaskWriteRow
) {
  return supabase.from("tasks").update(row).in("id", taskIds).select("*");
}

/** Retry without optional columns when the DB schema is not fully migrated yet. */
async function writeTaskRowWithSchemaFallback<T>(
  write: (row: TaskWriteRow) => PromiseLike<{
    data: T | null;
    error: { message?: string; code?: string } | null;
  }>,
  row: TaskWriteRow
): Promise<{ data: T; strippedKeys: string[] }> {
  const { data, strippedKeys } = await writeWithOptionalColumnFallback(
    write,
    row,
    OPTIONAL_TASK_WRITE_COLUMNS
  );

  return { data, strippedKeys };
}

/**
 * Guard against silent hierarchy-save failures. When a caller asks to change
 * `parent_task_id`, the optional-column fallback may strip it (schema not
 * migrated) or a trigger/RLS policy may reject the change while still returning
 * a row. In both cases the write looks successful but the parent never persists,
 * so we detect the mismatch and surface an actionable error instead.
 */
function assertParentTaskPersisted(input: {
  requestedParentId: string | null;
  returnedParentId: string | null;
  strippedKeys: string[];
  context: Record<string, unknown>;
}): void {
  if (input.strippedKeys.includes("parent_task_id")) {
    console.info("[move-under-task] parent_task_id column missing");
    throw new Error(
      "Task hierarchy could not be saved: the database is missing the parent_task_id column. Apply migrations 036_parent_task_id.sql and 046_task_hierarchy_protection.sql in Supabase."
    );
  }

  if (input.returnedParentId !== input.requestedParentId) {
    console.info("[move-under-task] parent_task_id did not persist");
    throw new Error(
      "Task hierarchy update did not persist — the parent change was rejected by the database. Please refresh and try again."
    );
  }
}

export async function createTask(
  mode: TaskViewMode,
  payload: TaskPayload
): Promise<Task> {
  const issue = (payload.Issue ?? "").trim();
  if (!issue) {
    throw new Error(`${fieldLabel("Issue")} is required.`);
  }

  const supabase = createClient();
  if (!payload.project_id) {
    throw new Error("Every task must belong to a project.");
  }

  const row: TaskWriteRow = {
    ...payloadToRow(payload, mode),
    title: issue,
    project_id: payload.project_id,
    ...(await auditFields(supabase)),
  };

  if (mode !== "client" && payload.parent_task_id) {
    row.parent_task_id = payload.parent_task_id;
  }

  let data: TaskRow;
  try {
    if (mode === "client") {
      const rpcRes = await clientCreateTaskRpc(
        supabase,
        payload.project_id,
        row as Record<string, unknown>
      );
      if (rpcRes.supported) {
        data = rpcRes.data;
      } else {
        ({ data } = await writeTaskRowWithSchemaFallback(
          (nextRow) => insertTaskRow(supabase, nextRow),
          row
        ));
      }
    } else {
      ({ data } = await writeTaskRowWithSchemaFallback(
        (nextRow) => insertTaskRow(supabase, nextRow),
        row
      ));
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/tasks_task_number|duplicate key|unique constraint/i.test(message)) {
      throw new Error(
        "Could not assign a task number. Run migration 055_renumber_project_tasks.sql in Supabase, then try again."
      );
    }
    throw hierarchyDatabaseError(err);
  }

  const task = rowToTask(data, mode);
  try {
    await logTaskEvent(
      task._uuid,
      "task_created",
      "Task Created",
      null,
      issue
    );
  } catch {
    /* history is best-effort */
  }
  return task;
}

export async function saveExecutionRanks(
  updates: { taskId: string; execution_rank: number }[]
): Promise<void> {
  if (updates.length === 0) return;

  const supabase = createClient();
  const audit = await auditFields(supabase);

  for (const update of updates) {
    const { strippedKeys } = await writeTaskRowWithSchemaFallback(
      (row) => updateTaskRow(supabase, update.taskId, row),
      { execution_rank: update.execution_rank, ...audit }
    );
    if (strippedKeys.includes("execution_rank")) {
      throw new Error(
        "Execution order could not be saved. Apply migration 062_task_execution_rank.sql in Supabase, then try again."
      );
    }
  }
}

export async function updateTask(
  mode: TaskViewMode,
  taskUuid: string,
  payload: TaskPayload
): Promise<Task> {
  const supabase = createClient();
  const row: TaskWriteRow = {
    ...payloadToRow(payload, mode),
    ...(await auditFields(supabase)),
  };

  const requestedParentChange = "parent_task_id" in payload;
  const requestedParentId = requestedParentChange
    ? payload.parent_task_id ?? null
    : null;

  if (requestedParentChange) {
    console.info("[move-under-task] updateTask →", {
      childTaskUuid: taskUuid,
      parentTaskUuid: requestedParentId,
      row,
    });
  }

  let data: TaskRow;
  let strippedKeys: string[] = [];
  try {
    if (mode === "client") {
      const rpcRes = await clientUpdateTaskRpc(
        supabase,
        taskUuid,
        row as Record<string, unknown>
      );
      if (rpcRes.supported) {
        data = rpcRes.data;
      } else {
        ({ data, strippedKeys } = await writeTaskRowWithSchemaFallback(
          (nextRow) => updateTaskRow(supabase, taskUuid, nextRow),
          row
        ));
      }
    } else {
      ({ data, strippedKeys } = await writeTaskRowWithSchemaFallback(
        (nextRow) => updateTaskRow(supabase, taskUuid, nextRow),
        row
      ));
    }
  } catch (err) {
    if (requestedParentChange) {
      const message = err instanceof Error ? err.message : String(err);
      console.info("[move-under-task] updateTask failed:", message);
    }
    throw hierarchyDatabaseError(err);
  }

  const task = rowToTask(data as TaskRow, mode);

  if (requestedParentChange) {
    console.info("[move-under-task] updateTask ←", {
      taskUuid,
      requestedParentId,
      returnedParentId: task.parent_task_id ?? null,
      strippedKeys,
    });
    assertParentTaskPersisted({
      requestedParentId,
      returnedParentId: task.parent_task_id ?? null,
      strippedKeys,
      context: { taskUuid, requestedParentId },
    });
  }

  return task;
}

export const BULK_UPDATE_CHUNK_SIZE = 100;

/** Apply the same field updates to a batch of tasks (single request). */
export async function updateTasksBulk(
  mode: TaskViewMode,
  taskIds: string[],
  updates: TaskPayload
): Promise<Task[]> {
  if (taskIds.length === 0) return [];

  const supabase = createClient();
  const row: TaskWriteRow = {
    ...payloadToRow(updates, mode),
    ...(await auditFields(supabase)),
  };

  const issue = (updates.Issue ?? "").trim();
  if (issue) {
    row.title = issue;
  }

  const requestedParentChange = "parent_task_id" in updates;
  const requestedParentId = requestedParentChange
    ? updates.parent_task_id ?? null
    : null;

  if (requestedParentChange) {
    console.info("[move-under-task] updateTasksBulk →", {
      childTaskUuids: taskIds,
      parentTaskUuid: requestedParentId,
      row,
    });
  }

  let data: TaskRow[];
  let strippedKeys: string[] = [];
  try {
    if (mode === "client") {
      const firstRes = await clientUpdateTaskRpc(
        supabase,
        taskIds[0],
        row as Record<string, unknown>
      );
      if (firstRes.supported) {
        const rest = await Promise.all(
          taskIds.slice(1).map(async (id) => {
            const res = await clientUpdateTaskRpc(
              supabase,
              id,
              row as Record<string, unknown>
            );
            if (!res.supported) {
              throw new Error("Client update boundary changed unexpectedly.");
            }
            return res.data;
          })
        );
        data = [firstRes.data, ...rest];
      } else {
        ({ data, strippedKeys } = await writeTaskRowWithSchemaFallback(
          (nextRow) => updateTaskRowsBulk(supabase, taskIds, nextRow),
          row
        ));
      }
    } else {
      ({ data, strippedKeys } = await writeTaskRowWithSchemaFallback(
        (nextRow) => updateTaskRowsBulk(supabase, taskIds, nextRow),
        row
      ));
    }
  } catch (err) {
    if (requestedParentChange) {
      const message = err instanceof Error ? err.message : String(err);
      console.info("[move-under-task] updateTasksBulk failed:", message);
    }
    throw hierarchyDatabaseError(err);
  }

  const rows = (data as TaskRow[]).map((rowData) => rowToTask(rowData, mode));

  if (requestedParentChange) {
    console.info("[move-under-task] updateTasksBulk ←", {
      requestedParentId,
      returnedRows: rows.map((t) => ({
        taskUuid: t._uuid,
        parent_task_id: t.parent_task_id ?? null,
      })),
      strippedKeys,
      expected: taskIds.length,
      received: rows.length,
    });

    if (rows.length !== taskIds.length) {
      console.info(
        "[move-under-task] bulk move affected fewer rows than requested",
        `${rows.length} of ${taskIds.length}`
      );
      throw new Error(
        "Task hierarchy update did not persist for all selected tasks — some rows were rejected by the database. Please refresh and try again."
      );
    }

    for (const updatedTask of rows) {
      assertParentTaskPersisted({
        requestedParentId,
        returnedParentId: updatedTask.parent_task_id ?? null,
        strippedKeys,
        context: { taskUuid: updatedTask._uuid, requestedParentId },
      });
    }
  }

  return rows;
}

export async function deleteTaskApi(
  _mode: TaskViewMode,
  taskUuid: string
): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("tasks").delete().eq("id", taskUuid);

  if (error) {
    throw new Error(supabaseErrorMessage(error));
  }
}

/** Delete multiple tasks by UUID. */
export async function deleteTasksApi(
  _mode: TaskViewMode,
  taskUuids: string[]
): Promise<void> {
  if (taskUuids.length === 0) return;

  const supabase = createClient();
  const { error } = await supabase.from("tasks").delete().in("id", taskUuids);

  if (error) {
    throw new Error(supabaseErrorMessage(error));
  }
}

function isMissingRpcError(error: { message?: string; code?: string } | null): boolean {
  const message = (error?.message ?? "").toLowerCase();
  const code = error?.code ?? "";
  return (
    code === "PGRST202" ||
    code === "42883" ||
    message.includes("could not find the function") ||
    message.includes("function public.renumber_project_tasks") ||
    message.includes("function public.set_task_display_number") ||
    (message.includes("schema cache") && message.includes("function"))
  );
}

const SUBTASK_NUMBER_OFFSET = 100_000;

async function renumberProjectTasksClient(
  projectId: string,
  moveMainTask?: { taskUuid: string; targetMainNumber: number }
): Promise<number> {
  const supabase = createClient();
  const { data: rows, error } = await supabase
    .from("tasks")
    .select("id, task_number, parent_task_id, created_at")
    .eq("project_id", projectId)
    .order("task_number", { ascending: true })
    .order("created_at", { ascending: true });

  if (error) {
    throw new Error(supabaseErrorMessage(error));
  }

  const tasks = rows ?? [];
  if (tasks.length === 0) return 0;

  const mains = tasks.filter((row) => !row.parent_task_id);
  const subs = tasks.filter((row) => Boolean(row.parent_task_id));

  if (moveMainTask && mains.length > 0) {
    const fromIndex = mains.findIndex((m) => m.id === moveMainTask.taskUuid);
    if (fromIndex >= 0) {
      const clampedTarget = Math.max(
        0,
        Math.min(mains.length - 1, moveMainTask.targetMainNumber - 1)
      );
      if (fromIndex !== clampedTarget) {
        const temp = mains[fromIndex];
        mains[fromIndex] = mains[clampedTarget];
        mains[clampedTarget] = temp;
      }
    }
  }

  const desired: { id: string; current: number; next: number }[] = [];
  mains.forEach((row, index) => {
    desired.push({
      id: row.id,
      current: row.task_number,
      next: index + 1,
    });
  });
  subs.forEach((row, index) => {
    desired.push({
      id: row.id,
      current: row.task_number,
      next: SUBTASK_NUMBER_OFFSET + index + 1,
    });
  });

  const toUpdate = desired.filter((item) => item.current !== item.next);
  if (toUpdate.length === 0) return tasks.length;

  for (let index = 0; index < toUpdate.length; index += 1) {
    const { error: tempError } = await supabase
      .from("tasks")
      .update({ task_number: -(index + 1) })
      .eq("id", toUpdate[index].id);
    if (tempError) {
      throw new Error(supabaseErrorMessage(tempError));
    }
  }

  for (let index = 0; index < toUpdate.length; index += 1) {
    const { error: finalError } = await supabase
      .from("tasks")
      .update({ task_number: toUpdate[index].next })
      .eq("id", toUpdate[index].id);
    if (finalError) {
      throw new Error(
        `${supabaseErrorMessage(finalError)} Run migration 055_renumber_project_tasks.sql if task numbers are still global.`
      );
    }
  }

  return tasks.length;
}

/** Renumber all main tasks in a project to 1..m and subtasks to 100001+ (current order preserved). */
export async function renumberProjectTasksApi(projectId: string): Promise<number> {
  return renumberProjectTasksClient(projectId);
}

/** Change a main task's display number within its project (swaps among main tasks if taken). */
export async function setTaskNumberApi(
  mode: TaskViewMode,
  taskUuid: string,
  newNumber: number
): Promise<Task> {
  if (!Number.isInteger(newNumber) || newNumber < 1) {
    throw new Error("Task number must be a positive integer.");
  }

  const supabase = createClient();
  const { data: current, error: currentError } = await supabase
    .from("tasks")
    .select("*")
    .eq("id", taskUuid)
    .single();

  if (currentError || !current) {
    throw new Error(
      currentError ? supabaseErrorMessage(currentError) : "Task not found."
    );
  }

  const currentRow = current as TaskRow;
  if (currentRow.project_id && !currentRow.parent_task_id) {
    await renumberProjectTasksClient(currentRow.project_id, {
      taskUuid,
      targetMainNumber: newNumber,
    });
    const { data: refreshed, error: refreshError } = await supabase
      .from("tasks")
      .select("*")
      .eq("id", taskUuid)
      .single();
    if (refreshError || !refreshed) {
      throw new Error(
        refreshError
          ? supabaseErrorMessage(refreshError)
          : "Failed to reload updated task."
      );
    }
    return rowToTask(refreshed as TaskRow, mode);
  }

  if (currentRow.task_number === newNumber) {
    return rowToTask(currentRow, mode);
  }

  let occupantQuery = supabase
    .from("tasks")
    .select("id, task_number")
    .eq("task_number", newNumber)
    .neq("id", taskUuid)
    .limit(1);

  occupantQuery =
    currentRow.project_id == null
      ? occupantQuery.is("project_id", null)
      : occupantQuery.eq("project_id", currentRow.project_id);

  const { data: occupants, error: occupantError } = await occupantQuery;
  if (occupantError) {
    throw new Error(supabaseErrorMessage(occupantError));
  }

  const occupant = occupants?.[0];
  if (occupant) {
    const tempNumber = -Math.abs(currentRow.task_number) - 1_000_000;
    const { error: tempError } = await supabase
      .from("tasks")
      .update({ task_number: tempNumber })
      .eq("id", taskUuid);
    if (tempError) throw new Error(supabaseErrorMessage(tempError));

    const { error: swapError } = await supabase
      .from("tasks")
      .update({ task_number: currentRow.task_number })
      .eq("id", occupant.id);
    if (swapError) throw new Error(supabaseErrorMessage(swapError));
  }

  const { data: updated, error: updateError } = await supabase
    .from("tasks")
    .update({ task_number: newNumber })
    .eq("id", taskUuid)
    .select("*")
    .single();

  if (updateError || !updated) {
    throw new Error(
      updateError
        ? `${supabaseErrorMessage(updateError)} Run migration 055_renumber_project_tasks.sql if task numbers are still global.`
        : "Failed to update task number."
    );
  }

  return rowToTask(updated as TaskRow, mode);
}

/** Client acknowledgement of a task or project update. */
export async function acknowledgeTask(
  mode: TaskViewMode,
  taskUuid: string,
  projectId: string | null | undefined
): Promise<Task> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("You must be signed in to acknowledge.");
  }

  const now = new Date().toISOString();
  let data: TaskRow;
  if (mode === "client") {
    const rpcRes = await clientAcknowledgeTaskRpc(supabase, taskUuid);
    if (rpcRes.supported) {
      data = rpcRes.data;
    } else {
      ({ data } = await writeTaskRowWithSchemaFallback<TaskRow>(
        (nextRow) =>
          supabase
            .from("tasks")
            .update(nextRow)
            .eq("id", taskUuid)
            .select("*")
            .single(),
        {
          acknowledged_by: user.id,
          acknowledged_at: now,
          ...(await auditFields(supabase)),
        }
      ));
    }
  } else {
    ({ data } = await writeTaskRowWithSchemaFallback<TaskRow>(
      (nextRow) =>
        supabase
          .from("tasks")
          .update(nextRow)
          .eq("id", taskUuid)
          .select("*")
          .single(),
      {
        acknowledged_by: user.id,
        acknowledged_at: now,
        ...(await auditFields(supabase)),
      }
    ));
  }

  const task = rowToTask(data, mode);

  try {
    await logTaskEvent(taskUuid, "field_change", "Acknowledged", null, now);
    if (projectId) {
      const { logProjectActivity } = await import("@/lib/tasks/projectActivity");
      await logProjectActivity({
        projectId,
        taskId: taskUuid,
        eventType: "client_acknowledged",
        summary: `Client acknowledged task #${task.id}`,
        detail: task.Issue ?? undefined,
        clientVisible: true,
      });
      const { notifyProjectAcknowledged } = await import("@/lib/tasks/notifications");
      void notifyProjectAcknowledged({ projectId, task });
    }
  } catch {
    /* best-effort */
  }

  return task;
}

type ProfileRow = {
  id: string;
  email: string | null;
  display_name?: string | null;
};

function mapProfilesToAppUsers(rows: ProfileRow[]): AppUser[] {
  return rows.map((profile) => {
    const email = profile.email ?? "";
    const localPart = email.split("@")[0] ?? email;
    const displayName = profile.display_name?.trim();
    return {
      id: profile.id,
      name: displayName || localPart || email,
      email,
    };
  });
}

/** Profiles for internal SB Owner pickers (admin + internal). Returns [] if unavailable. */
export async function fetchAppUsers(): Promise<AppUser[]> {
  const supabase = createClient();

  if (!isSchemaFeatureMarkedMissing(PROFILE_DISPLAY_NAME_FEATURE)) {
    const withDisplayName = await supabase
      .from("profiles")
      .select("id, email, display_name")
      .in("role", ["admin", "internal"])
      .order("email");

    if (!withDisplayName.error) {
      return mapProfilesToAppUsers((withDisplayName.data ?? []) as ProfileRow[]);
    }

    if (isMissingColumnError(withDisplayName.error, "display_name")) {
      markSchemaFeatureMissing(PROFILE_DISPLAY_NAME_FEATURE);
    } else {
      console.error("fetchAppUsers failed:", withDisplayName.error.message);
      return [];
    }
  }

  const fallback = await supabase
    .from("profiles")
    .select("id, email")
    .in("role", ["admin", "internal"])
    .order("email");

  if (fallback.error) {
    console.error("fetchAppUsers failed:", fallback.error.message);
    return [];
  }

  return mapProfilesToAppUsers((fallback.data ?? []) as ProfileRow[]);
}
