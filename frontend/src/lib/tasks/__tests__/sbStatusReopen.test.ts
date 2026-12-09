import assert from "node:assert/strict";
import test from "node:test";
import { SB_STATUS_OPTIONS } from "../constants";
import { computeProjectTaskStats } from "../projectStats";
import { summaryFilterPatch } from "../summaryFilters";
import { isTaskComplete } from "../taskDates";
import type { Task, TaskFilters } from "../types";
import { filterAndSortTasks } from "../utils";
import {
  reopenFieldsForSbStatus,
  sbStatusChangeRequiresPredecessorCheck,
} from "../sbStatusReopen";

const EMPTY_FILTERS: TaskFilters = {
  searchQuery: "",
  columnFilters: {},
  columnMultiFilters: {},
  priority: "",
  status: "",
  sbStatus: "",
  sbPriority: "",
  sbOwners: [],
  area: "ALL",
  visibilityScope: "",
  due: "",
  risk: "",
  sort: "id",
};

function completedTask(sbStatus: string): Task {
  return {
    id: 7,
    _uuid: "task-7",
    Issue: "Marked complete by mistake",
    status: "Complete",
    "Date Completed": "2026-12-01",
    "SB Status": sbStatus,
  };
}

test("SB Status Finished is listed as completed and excluded from overdue", () => {
  const finished: Task = {
    id: 1,
    _uuid: "take-over",
    Issue: "Take-over check",
    status: "Pending",
    "Date Due": "2020-01-01",
    "SB Status": "Finished",
  };
  const stillOpen: Task = {
    id: 3,
    _uuid: "leakages",
    Issue: "Leakages",
    status: "Pending",
    "Date Due": "2020-01-02",
    "SB Status": "In planning",
  };

  assert.equal(isTaskComplete(finished), true);
  assert.equal(isTaskComplete(stillOpen), false);

  const overdue = filterAndSortTasks([finished, stillOpen], {
    ...EMPTY_FILTERS,
    ...summaryFilterPatch("overdue").filters,
  });
  assert.deepEqual(
    overdue.map((task) => task.id),
    [3]
  );

  const completed = filterAndSortTasks([finished, stillOpen], {
    ...EMPTY_FILTERS,
    ...summaryFilterPatch("completed").filters,
  });
  assert.deepEqual(
    completed.map((task) => task.id),
    [1]
  );

  const stats = computeProjectTaskStats([finished, stillOpen]);
  assert.equal(stats.completed, 1);
  assert.equal(stats.open, 1);
  assert.equal(stats.overdue, 1);
});

test("changing a completed task to any non-finished SB status reopens it", () => {
  const task = completedTask("Finished");
  const reopenStatuses = SB_STATUS_OPTIONS.filter((status) => status !== "Finished");

  for (const next of reopenStatuses) {
    const payload = reopenFieldsForSbStatus(task, next);
    assert.equal(payload["SB Status"], next);
    assert.equal(payload.status, "Pending");
    assert.equal(payload["Date Completed"], "");
  }

  const cleared = reopenFieldsForSbStatus(task, "");
  assert.equal(cleared["SB Status"], "");
  assert.equal(cleared.status, "Pending");
  assert.equal(cleared["Date Completed"], "");
});

test("a reopened task leaves the completed summary filter", () => {
  const task = completedTask("Finished");
  const payload = reopenFieldsForSbStatus(task, "In execution");
  const updated: Task = { ...task, ...payload };
  const completedPatch = summaryFilterPatch("completed");
  const visible = filterAndSortTasks([updated], {
    ...EMPTY_FILTERS,
    ...completedPatch.filters,
  });

  assert.deepEqual(visible, []);
});

test("setting SB status to Finished keeps a completed task completed", () => {
  const task = completedTask("In execution");
  const payload = reopenFieldsForSbStatus(task, "Finished");

  assert.deepEqual(payload, { "SB Status": "Finished" });
});

test("reopening a completed task is not blocked by predecessor checks", () => {
  const task = completedTask("Finished");

  assert.equal(sbStatusChangeRequiresPredecessorCheck(task, "In planning"), false);
  assert.equal(sbStatusChangeRequiresPredecessorCheck(task, "In execution"), false);
  assert.equal(sbStatusChangeRequiresPredecessorCheck(task, "On Hold"), false);
  assert.equal(sbStatusChangeRequiresPredecessorCheck(task, "Not started"), false);

  const open: Task = {
    id: 9,
    _uuid: "task-9",
    status: "Pending",
    "SB Status": "Not started",
  };
  assert.equal(sbStatusChangeRequiresPredecessorCheck(open, "In execution"), true);
  assert.equal(sbStatusChangeRequiresPredecessorCheck(open, "On Hold"), false);
});

test("changing SB status on an open task does not rewrite client status", () => {
  const task: Task = {
    id: 8,
    _uuid: "task-8",
    Issue: "Still open",
    status: "Issue",
    "SB Status": "In planning",
  };
  const payload = reopenFieldsForSbStatus(task, "On Hold");

  assert.deepEqual(payload, { "SB Status": "On Hold" });
});
