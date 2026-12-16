export const ACTION_UNDO_DURATION_MS = 10_000;

export type DeleteUndoTaskSummary = {
  id: number;
  Issue?: string | null;
};

export function deleteUndoTitle(count: number): string {
  if (count <= 1) return "Task deleted";
  return `${count} tasks deleted`;
}

export function deleteUndoMessage(tasks: DeleteUndoTaskSummary[]): string {
  if (tasks.length === 1) {
    const task = tasks[0];
    const title = (task.Issue ?? "").trim() || "Untitled task";
    return `${task.id} · ${title}`;
  }
  return `${tasks.length} tasks removed from this project`;
}

/** Previous toast must run its commit when replaced by a newer undoable action. */
export function shouldFlushCommitOnReplace(previousHadCommit: boolean): boolean {
  return previousHadCommit;
}

export function ganttScheduleUndoTitle(): string {
  return "Schedule updated";
}

export function ganttScheduleUndoMessage(task: {
  id: number;
  Issue?: string | null;
}): string {
  const title = (task.Issue ?? "").trim() || "Untitled task";
  return `${task.id} · ${title}`;
}

/** True when a Gantt From/To change should offer Undo. */
export function shouldOfferGanttScheduleUndo(
  previousStart: string,
  previousEnd: string,
  nextStart: string,
  nextEnd: string
): boolean {
  return previousStart !== nextStart || previousEnd !== nextEnd;
}
