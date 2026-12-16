import assert from "node:assert/strict";
import test from "node:test";
import {
  GANTT_DATE_COLUMN_WIDTH,
  GANTT_DAYS_COLUMN_WIDTH,
  GANTT_NAME_COLUMN_WIDTH,
  buildGanttTasks,
  collectTasksForGantt,
  formatGanttTableDate,
  ganttTaskDurationDays,
  resolveGanttScheduleEdit,
} from "../ganttTasks";
import type { Task } from "../types";

const MAIN_CONTROL: Task = {
  id: 1,
  _uuid: "uuid-control",
  project_id: "proj-1",
  Issue: "Control system",
  areaCode: "CSP",
  status: "In Progress",
  "Intervention Date": "2026-01-05",
  "Date Due": "2026-01-06",
};

const SUB_PLC: Task = {
  id: 2,
  _uuid: "uuid-plc",
  project_id: "proj-1",
  parent_task_id: "uuid-control",
  Issue: "PLC",
  status: "Pending",
  "Intervention Date": "2026-01-05",
  "Date Due": "2026-01-20",
};

const SUB_CABINET: Task = {
  id: 3,
  _uuid: "uuid-cabinet",
  project_id: "proj-1",
  parent_task_id: "uuid-control",
  Issue: "Control Cabinet",
  status: "Pending",
  "Intervention Date": "2026-01-10",
  "Date Due": "2026-01-12",
};

const MAIN_WETTING: Task = {
  id: 4,
  _uuid: "uuid-wetting",
  project_id: "proj-1",
  Issue: "Wetting spray",
  areaCode: "CWE",
  status: "In Progress",
  "Intervention Date": "2026-01-12",
  "Date Due": "2026-01-18",
};

const SUB_SD_PRINT: Task = {
  id: 5,
  _uuid: "uuid-sd-print",
  project_id: "proj-1",
  parent_task_id: "uuid-wetting",
  Issue: "SD print",
  status: "Completed",
  "Intervention Date": "2025-12-18",
  "Date Due": "2025-12-18",
  is_milestone: true,
};

const ALL_PROJECT_TASKS: Task[] = [
  MAIN_CONTROL,
  SUB_PLC,
  SUB_CABINET,
  MAIN_WETTING,
  SUB_SD_PRINT,
];

test("collectTasksForGantt includes related subtasks even when table rows are collapsed mains only", () => {
  // Table visibleTasks with every parent collapsed = mains only
  const collapsedTableRows = [MAIN_CONTROL, MAIN_WETTING];

  const forGantt = collectTasksForGantt(collapsedTableRows, ALL_PROJECT_TASKS);

  assert.deepEqual(
    forGantt.map((task) => task._uuid),
    [
      "uuid-control",
      "uuid-plc",
      "uuid-cabinet",
      "uuid-wetting",
      "uuid-sd-print",
    ]
  );
});

test("buildGanttTasks nests subtasks under each main task project group", () => {
  const source = collectTasksForGantt(
    [MAIN_CONTROL, MAIN_WETTING],
    ALL_PROJECT_TASKS
  );
  const { ganttTasks } = buildGanttTasks(source);

  assert.deepEqual(
    ganttTasks.map((row) => ({ id: row.id, type: row.type, project: row.project })),
    [
      { id: "group-uuid-control", type: "project", project: undefined },
      { id: "uuid-plc", type: "task", project: "group-uuid-control" },
      { id: "uuid-cabinet", type: "task", project: "group-uuid-control" },
      { id: "group-uuid-wetting", type: "project", project: undefined },
      {
        id: "uuid-sd-print",
        type: "milestone",
        project: "group-uuid-wetting",
      },
    ]
  );
});

test("buildGanttTasks pulls related subtasks from hierarchySource when only mains are passed", () => {
  const { ganttTasks } = buildGanttTasks(
    [MAIN_CONTROL, MAIN_WETTING],
    [],
    ALL_PROJECT_TASKS
  );

  assert.ok(
    ganttTasks.some((row) => row.id === "uuid-plc"),
    "PLC subtask must appear even when only main tasks are in the tasks list"
  );
  assert.ok(
    ganttTasks.some((row) => row.id === "uuid-sd-print"),
    "Wetting spray subtasks must appear from hierarchySource"
  );
  assert.equal(
    ganttTasks.filter((row) => row.type === "project").length,
    2
  );
});

test("formatGanttTableDate returns compact short date without weekday", () => {
  const aug28 = new Date(2026, 7, 28, 12, 0, 0);
  const formatted = formatGanttTableDate(aug28);

  assert.equal(formatted, "28 Aug 26");
  assert.equal(formatted.includes("Fri"), false);
  assert.equal(formatted.includes("August"), false);
});

test("Gantt table column widths keep date and days columns compact", () => {
  const namePx = Number.parseInt(GANTT_NAME_COLUMN_WIDTH, 10);
  const datePx = Number.parseInt(GANTT_DATE_COLUMN_WIDTH, 10);
  const daysPx = Number.parseInt(GANTT_DAYS_COLUMN_WIDTH, 10);

  assert.equal(Number.isFinite(namePx) && namePx <= 240, true);
  assert.equal(Number.isFinite(datePx) && datePx <= 90, true);
  assert.equal(Number.isFinite(daysPx) && daysPx <= 60, true);
});

test("ganttTaskDurationDays computes calendar day span for Gantt rows", () => {
  const start = new Date(2026, 7, 28, 12, 0, 0);
  const nextDay = new Date(2026, 7, 29, 12, 0, 0);
  const eightDaysLater = new Date(2026, 8, 5, 12, 0, 0);

  assert.equal(ganttTaskDurationDays(start, nextDay), 1);
  assert.equal(ganttTaskDurationDays(start, eightDaysLater), 8);
  assert.equal(ganttTaskDurationDays(start, start, true), 0);
});

test("resolveGanttScheduleEdit updates start date, end date, or duration in days", () => {
  const start = new Date(2026, 7, 20, 12, 0, 0); // 2026-08-20
  const end = new Date(2026, 7, 25, 12, 0, 0); // 2026-08-25 (5 days)

  // Editing Days -> keeps From date and updates To date
  assert.deepEqual(
    resolveGanttScheduleEdit(start, end, { type: "days", days: 10 }),
    {
      startDate: "2026-08-20",
      endDate: "2026-08-30",
    }
  );

  // Editing From date before To date -> keeps To date
  assert.deepEqual(
    resolveGanttScheduleEdit(start, end, {
      type: "start",
      startDate: "2026-08-22",
    }),
    {
      startDate: "2026-08-22",
      endDate: "2026-08-25",
    }
  );

  // Editing From date after To date -> shifts To date preserving 5-day duration
  assert.deepEqual(
    resolveGanttScheduleEdit(start, end, {
      type: "start",
      startDate: "2026-08-28",
    }),
    {
      startDate: "2026-08-28",
      endDate: "2026-09-02",
    }
  );

  // Editing To date after From date -> keeps From date
  assert.deepEqual(
    resolveGanttScheduleEdit(start, end, {
      type: "end",
      endDate: "2026-08-29",
    }),
    {
      startDate: "2026-08-20",
      endDate: "2026-08-29",
    }
  );

  // Editing To date on/before From date -> adjusts From date to 1 day before To date
  assert.deepEqual(
    resolveGanttScheduleEdit(start, end, {
      type: "end",
      endDate: "2026-08-18",
    }),
    {
      startDate: "2026-08-17",
      endDate: "2026-08-18",
    }
  );

  // Invalid inputs return null
  assert.equal(
    resolveGanttScheduleEdit(start, end, { type: "days", days: 0 }),
    null
  );
  assert.equal(
    resolveGanttScheduleEdit(start, end, { type: "start", startDate: "" }),
    null
  );
});
