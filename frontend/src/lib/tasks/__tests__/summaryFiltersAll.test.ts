import assert from "node:assert/strict";
import test from "node:test";
import { CLIENT_STATUS_FILTER_ALL } from "../constants";
import {
  SUMMARY_FILTER_BANNER_LABELS,
  SUMMARY_FILTER_TOOLTIPS,
  resolveActiveSummaryFilter,
  shouldShowSummaryFilterBanner,
  summaryFilterPatch,
} from "../summaryFilters";
import type { Task, TaskFilters } from "../types";
import { filterAndSortTasks } from "../utils";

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

const TASKS: Task[] = [
  {
    id: 1,
    _uuid: "task-1",
    Issue: "Inspect reactor feed",
    status: "Pending",
    Priority: "High",
    areaCode: "REA",
  },
  {
    id: 2,
    _uuid: "task-2",
    Issue: "Commission cooling loop",
    status: "Complete",
    Priority: "Low",
    areaCode: "CWE",
  },
  {
    id: 3,
    _uuid: "task-3",
    Issue: "Check control system",
    status: "Issue",
    Priority: "Medium",
    areaCode: "CSP",
  },
];

test("summaryFilterPatch('all') sets CLIENT_STATUS_FILTER_ALL and clears quick flags", () => {
  const patch = summaryFilterPatch("all");

  assert.equal(patch.filters.status, CLIENT_STATUS_FILTER_ALL);
  assert.equal(patch.filters.due, "");
  assert.equal(patch.showRecentOnly, false);
  assert.equal(Boolean(patch.waitingOnly), false);
  assert.equal(Boolean(patch.clientActivityOnly), false);
  assert.equal(Boolean(patch.attentionOnly), false);
  assert.equal(Boolean(patch.myTasksOnly), false);
  assert.equal(Boolean(patch.unacknowledgedOnly), false);
  assert.ok(SUMMARY_FILTER_TOOLTIPS.all.length > 0);
  assert.ok(SUMMARY_FILTER_BANNER_LABELS.all.length > 0);
});

test("filterAndSortTasks with summaryFilterPatch('all') returns both open and completed tasks", () => {
  const allPatch = summaryFilterPatch("all");
  const allVisible = filterAndSortTasks(TASKS, {
    ...EMPTY_FILTERS,
    ...allPatch.filters,
  });
  assert.deepEqual(
    allVisible.map((t) => t.id),
    [1, 2, 3]
  );

  const openPatch = summaryFilterPatch("open");
  const openVisible = filterAndSortTasks(TASKS, {
    ...EMPTY_FILTERS,
    ...openPatch.filters,
  });
  assert.deepEqual(
    openVisible.map((t) => t.id),
    [1, 3]
  );

  const completedPatch = summaryFilterPatch("completed");
  const completedVisible = filterAndSortTasks(TASKS, {
    ...EMPTY_FILTERS,
    ...completedPatch.filters,
  });
  assert.deepEqual(
    completedVisible.map((t) => t.id),
    [2]
  );
});

test("shouldShowSummaryFilterBanner returns false for 'all' and null, and true for restricting summary filters", () => {
  assert.equal(shouldShowSummaryFilterBanner("all"), false);
  assert.equal(shouldShowSummaryFilterBanner(null), false);
  assert.equal(shouldShowSummaryFilterBanner("open"), true);
  assert.equal(shouldShowSummaryFilterBanner("completed"), true);
  assert.equal(shouldShowSummaryFilterBanner("overdue"), true);
  assert.equal(shouldShowSummaryFilterBanner("waiting"), true);
});

test("resolveActiveSummaryFilter reflects 'all' only when unfiltered and showing all statuses", () => {
  assert.equal(
    resolveActiveSummaryFilter({
      summaryFilter: "all",
      status: CLIENT_STATUS_FILTER_ALL,
      activeChipCount: 0,
      hasQuickFlag: false,
    }),
    "all"
  );

  assert.equal(
    resolveActiveSummaryFilter({
      summaryFilter: "all",
      status: CLIENT_STATUS_FILTER_ALL,
      activeChipCount: 1,
      hasQuickFlag: false,
    }),
    null
  );

  assert.equal(
    resolveActiveSummaryFilter({
      summaryFilter: null,
      status: CLIENT_STATUS_FILTER_ALL,
      activeChipCount: 0,
      hasQuickFlag: false,
    }),
    "all"
  );

  assert.equal(
    resolveActiveSummaryFilter({
      summaryFilter: null,
      status: "",
      activeChipCount: 0,
      hasQuickFlag: false,
    }),
    null
  );

  assert.equal(
    resolveActiveSummaryFilter({
      summaryFilter: "open",
      status: "",
      activeChipCount: 0,
      hasQuickFlag: false,
    }),
    "open"
  );
});
