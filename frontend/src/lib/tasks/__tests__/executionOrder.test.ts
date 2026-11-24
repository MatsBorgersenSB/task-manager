import assert from "node:assert/strict";
import test from "node:test";
import { payloadToRow, rowToTask, type TaskRow } from "../db-mapper";
import {
  compareExecutionOrder,
  executionReorderBlockedReason,
  planSiblingMove,
  planSiblingReorder,
  sortByExecutionOrder,
} from "../executionOrder";
import { getTableColumns } from "../labels";
import type { Task, TaskFilters } from "../types";
import type { TaskDependency } from "@/lib/templates/types";

function task(partial: Partial<Task> & Pick<Task, "id" | "_uuid">): Task {
  return {
    Issue: partial.Issue ?? `Task ${partial.id}`,
    status: "Pending",
    ...partial,
  };
}

const filters = (partial: Partial<TaskFilters> = {}): TaskFilters => ({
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
  ...partial,
});

test("sortByExecutionOrder places ranked open tasks first, then unranked by due date, then completed", () => {
  const tasks = [
    task({
      id: 3,
      _uuid: "c",
      status: "Complete",
      execution_rank: 1,
      "Date Due": "2026-01-01",
    }),
    task({
      id: 2,
      _uuid: "b",
      execution_rank: null,
      "Date Due": "2026-06-01",
    }),
    task({
      id: 4,
      _uuid: "d",
      execution_rank: null,
      "Date Due": "2026-02-01",
    }),
    task({ id: 1, _uuid: "a", execution_rank: 2, "Date Due": "2026-12-01" }),
    task({ id: 5, _uuid: "e", execution_rank: 1, "Date Due": "2026-12-01" }),
    task({
      id: 6,
      _uuid: "f",
      "SB Status": "Finished",
      execution_rank: 1,
    }),
  ];

  assert.deepEqual(
    sortByExecutionOrder(tasks).map((row) => row._uuid),
    ["e", "a", "d", "b", "c", "f"]
  );
  assert.ok(compareExecutionOrder(tasks[4], tasks[3]) < 0);
});

test("planSiblingReorder numbers only the open siblings that were reordered", () => {
  const tasks = [
    task({ id: 1, _uuid: "a", project_id: "p", execution_rank: 1 }),
    task({ id: 2, _uuid: "b", project_id: "p", execution_rank: 2 }),
    task({ id: 3, _uuid: "c", project_id: "p", execution_rank: 3 }),
    task({
      id: 4,
      _uuid: "child",
      project_id: "p",
      parent_task_id: "a",
      execution_rank: 1,
    }),
    task({
      id: 5,
      _uuid: "done",
      project_id: "p",
      status: "Complete",
      execution_rank: 9,
    }),
  ];

  const plan = planSiblingReorder(tasks, [], "c", "a");
  assert.equal(plan.changed, true);
  assert.deepEqual(plan.updates, [
    { taskId: "c", execution_rank: 1 },
    { taskId: "a", execution_rank: 2 },
    { taskId: "b", execution_rank: 3 },
  ]);
});

test("planSiblingReorder rejects a move ahead of a direct finish-to-start predecessor", () => {
  const tasks = [
    task({ id: 1, _uuid: "a", project_id: "p", execution_rank: 1 }),
    task({ id: 2, _uuid: "b", project_id: "p", execution_rank: 2 }),
  ];
  const deps: TaskDependency[] = [
    {
      id: "d1",
      project_id: "p",
      predecessor_task_id: "a",
      successor_task_id: "b",
      dependency_type: "FS",
      lag_days: 0,
    },
  ];

  assert.throws(
    () => planSiblingReorder(tasks, deps, "b", "a"),
    /waits on/
  );
});

test("planSiblingMove leaves an already-first task unranked", () => {
  const tasks = [
    task({ id: 1, _uuid: "a", project_id: "p" }),
    task({ id: 2, _uuid: "b", project_id: "p" }),
  ];
  const plan = planSiblingMove(tasks, [], "a", "up");
  assert.equal(plan.changed, false);
  assert.deepEqual(plan.updates, []);
});

test("execution reorder stays blocked while search, filters, or area grouping are active", () => {
  assert.equal(
    executionReorderBlockedReason({ filters: filters() }),
    null
  );
  assert.match(
    executionReorderBlockedReason({
      filters: filters({ searchQuery: "pump" }),
    }) ?? "",
    /search/i
  );
  assert.match(
    executionReorderBlockedReason({
      filters: filters(),
      groupByArea: true,
    }) ?? "",
    /area/i
  );
});

test("execution rank is internal: client rows and writes omit it, the client table has no sequence column", () => {
  const row = {
    id: "uuid-1",
    task_number: 1,
    project_id: "p",
    title: "Inspect",
    description: null,
    status: "Pending",
    priority: null,
    assigned_to: null,
    responsible: null,
    created_by: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_by: null,
    updated_at: null,
    registration_date: null,
    risk: null,
    risk_comment: null,
    date_due: null,
    intervention_date: null,
    intervention_hours: null,
    date_completed: null,
    sb_status: null,
    sb_priority: "High",
    sb_owner: null,
    sb_note: null,
    response_sb: null,
    area_name: null,
    area_code: null,
    visibility_scope: "internal_client",
    parent_task_id: null,
    execution_rank: 4,
  } as TaskRow;

  const internal = rowToTask(row, "internal");
  const client = rowToTask(row, "client");
  assert.equal(internal.execution_rank, 4);
  assert.equal("execution_rank" in client, false);
  assert.equal("SB Priority" in client, false);

  const written = payloadToRow(
    { execution_rank: 3, Issue: "Inspect" },
    "client"
  );
  assert.equal("execution_rank" in written, false);

  const internalWrite = payloadToRow({ execution_rank: 3 }, "internal");
  assert.equal(internalWrite.execution_rank, 3);

  assert.equal(
    getTableColumns("client").some((col) => col.id === "execution_order"),
    false
  );
  assert.equal(
    getTableColumns("internal").some((col) => col.id === "execution_order"),
    true
  );
});
