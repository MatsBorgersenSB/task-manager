import { buildActiveFilterChips } from "@/lib/tasks/activeFilterChips";
import { isTaskCompleted } from "@/lib/tasks/dependencies";
import { taskDateValue } from "@/lib/tasks/taskDates";
import type { Task, TaskFilters } from "@/lib/tasks/types";
import type { TaskDependency } from "@/lib/templates/types";

export type ExecutionRankUpdate = {
  taskId: string;
  execution_rank: number;
};

export type ExecutionRankPlan = {
  changed: boolean;
  updates: ExecutionRankUpdate[];
};

export class ExecutionOrderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExecutionOrderError";
  }
}

function parentKey(task: Task): string | null {
  return task.parent_task_id ?? null;
}

export function isClosedForSequence(task: Task): boolean {
  if (isTaskCompleted(task)) return true;
  return (task["SB Status"] ?? "").trim().toLowerCase() === "finished";
}

function compareDue(a: Task, b: Task): number {
  const dueA = taskDateValue(a["Date Due"]);
  const dueB = taskDateValue(b["Date Due"]);
  if (!dueA && !dueB) return 0;
  if (!dueA) return 1;
  if (!dueB) return -1;
  return dueA.localeCompare(dueB);
}

/** Open ranked tasks, then open unranked tasks, then completed tasks. */
export function compareExecutionOrder(a: Task, b: Task): number {
  const aDone = isClosedForSequence(a);
  const bDone = isClosedForSequence(b);
  if (aDone !== bDone) return aDone ? 1 : -1;

  if (!aDone) {
    const aRank = a.execution_rank;
    const bRank = b.execution_rank;
    const aPlaced = aRank != null;
    const bPlaced = bRank != null;
    if (aPlaced !== bPlaced) return aPlaced ? -1 : 1;
    if (aPlaced && bPlaced && aRank !== bRank) return aRank - bRank;
    if (!aPlaced) {
      const due = compareDue(a, b);
      if (due !== 0) return due;
    }
  }

  return a.id - b.id;
}

export function sortByExecutionOrder(tasks: Task[]): Task[] {
  return [...tasks].sort(compareExecutionOrder);
}

function openSiblings(tasks: Task[], moved: Task): Task[] {
  const parent = parentKey(moved);
  const project = moved.project_id ?? null;
  return tasks.filter((task) => {
    if (isClosedForSequence(task)) return false;
    if (parentKey(task) !== parent) return false;
    if ((task.project_id ?? null) !== project) return false;
    return true;
  });
}

function ranksMatch(tasks: Task[], updates: ExecutionRankUpdate[]): boolean {
  const byId = new Map(tasks.map((task) => [task._uuid, task]));
  return updates.every((update) => {
    const current = byId.get(update.taskId);
    return current?.execution_rank === update.execution_rank;
  });
}

function assertDirectFinishToStart(
  ordered: Task[],
  dependencies: TaskDependency[]
): void {
  const index = new Map(ordered.map((task, position) => [task._uuid, position]));
  const byId = new Map(ordered.map((task) => [task._uuid, task]));

  for (const dependency of dependencies) {
    if ((dependency.dependency_type ?? "FS") !== "FS") continue;
    const predecessorAt = index.get(dependency.predecessor_task_id);
    const successorAt = index.get(dependency.successor_task_id);
    if (predecessorAt == null || successorAt == null) continue;
    if (predecessorAt > successorAt) {
      const predecessor = byId.get(dependency.predecessor_task_id);
      const name = predecessor?.Issue?.trim() || "a predecessor";
      throw new ExecutionOrderError(
        `Cannot place this task before "${name}", which it waits on.`
      );
    }
  }
}

/**
 * Place `movedId` immediately before `beforeId` among its open siblings.
 * `beforeId` null appends it. Completed tasks keep their stored rank.
 */
export function planSiblingReorder(
  tasks: Task[],
  dependencies: TaskDependency[],
  movedId: string,
  beforeId: string | null
): ExecutionRankPlan {
  const moved = tasks.find((task) => task._uuid === movedId);
  if (!moved) {
    throw new ExecutionOrderError("Task not found.");
  }
  if (isClosedForSequence(moved)) {
    throw new ExecutionOrderError(
      "Completed tasks stay out of the active sequence."
    );
  }

  const siblings = sortByExecutionOrder(openSiblings(tasks, moved));
  if (beforeId && beforeId !== movedId) {
    const before = tasks.find((task) => task._uuid === beforeId);
    if (
      !before ||
      isClosedForSequence(before) ||
      parentKey(before) !== parentKey(moved) ||
      (before.project_id ?? null) !== (moved.project_id ?? null)
    ) {
      throw new ExecutionOrderError(
        "Drop the task onto another open task in the same group."
      );
    }
  }

  const without = siblings.filter((task) => task._uuid !== movedId);
  let next: Task[];
  if (!beforeId || beforeId === movedId) {
    next = beforeId === movedId ? siblings : [...without, moved];
  } else {
    const index = without.findIndex((task) => task._uuid === beforeId);
    if (index < 0) {
      throw new ExecutionOrderError(
        "Drop the task onto another open task in the same group."
      );
    }
    next = [...without.slice(0, index), moved, ...without.slice(index)];
  }

  assertDirectFinishToStart(next, dependencies);

  const updates = next.map((task, position) => ({
    taskId: task._uuid,
    execution_rank: position + 1,
  }));
  const changed = !ranksMatch(tasks, updates);
  return { changed, updates: changed ? updates : [] };
}

export function planSiblingMove(
  tasks: Task[],
  dependencies: TaskDependency[],
  movedId: string,
  direction: "up" | "down"
): ExecutionRankPlan {
  const moved = tasks.find((task) => task._uuid === movedId);
  if (!moved) {
    throw new ExecutionOrderError("Task not found.");
  }
  const siblings = sortByExecutionOrder(openSiblings(tasks, moved));
  const index = siblings.findIndex((task) => task._uuid === movedId);
  if (index < 0) {
    return { changed: false, updates: [] };
  }
  if (direction === "up") {
    if (index === 0) return { changed: false, updates: [] };
    return planSiblingReorder(
      tasks,
      dependencies,
      movedId,
      siblings[index - 1]._uuid
    );
  }
  if (index >= siblings.length - 1) return { changed: false, updates: [] };
  const afterNext = siblings[index + 2];
  return planSiblingReorder(
    tasks,
    dependencies,
    movedId,
    afterNext?._uuid ?? null
  );
}

export function executionReorderBlockedReason(input: {
  filters: TaskFilters;
  groupByArea?: boolean;
  viewRestricted?: boolean;
}): string | null {
  if (input.viewRestricted) {
    return "Turn off quick filters before changing the sequence.";
  }
  if (input.groupByArea) {
    return "Turn off area grouping before changing the sequence.";
  }
  if (buildActiveFilterChips(input.filters, "internal").length > 0) {
    return "Clear search and filters before changing the sequence.";
  }
  return null;
}
