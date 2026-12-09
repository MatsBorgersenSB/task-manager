import { isStartedOrCompletedStatus } from "@/lib/tasks/dependencies";
import type { Task, TaskPayload } from "@/lib/tasks/types";
import { isTaskComplete } from "@/lib/tasks/taskDates";

/** SB statuses that mean the task is done. Any other value reopens a completed task. */
const COMPLETED_SB_STATUSES = new Set(["finished", "complete", "completed"]);

export function isCompletedSbStatus(status: string | null | undefined): boolean {
  return COMPLETED_SB_STATUSES.has((status ?? "").trim().toLowerCase());
}

/**
 * SB Status write plus the fields needed to leave the completed filter.
 * A completed task moved to any status other than Finished is reopened.
 */
export function reopenFieldsForSbStatus(
  task: Pick<Task, "status" | "Date Completed">,
  nextSbStatus: string
): TaskPayload {
  const payload: TaskPayload = { "SB Status": nextSbStatus };
  if (isCompletedSbStatus(nextSbStatus) || !isTaskComplete(task)) {
    return payload;
  }

  if ((task.status ?? "").trim() === "Complete") {
    payload.status = "Pending";
  }
  if ((task["Date Completed"] ?? "").trim()) {
    payload["Date Completed"] = "";
  }
  return payload;
}

/** Predecessor lock applies when starting work, not when undoing a mistaken completion. */
export function sbStatusChangeRequiresPredecessorCheck(
  task: Pick<Task, "status" | "Date Completed">,
  nextSbStatus: string
): boolean {
  if (!isStartedOrCompletedStatus(nextSbStatus)) return false;
  if (isTaskComplete(task) && !isCompletedSbStatus(nextSbStatus)) return false;
  return true;
}
