import assert from "node:assert/strict";
import test from "node:test";
import { ViewMode } from "gantt-task-react";
import { GANTT_TIMELINE_SCALE_CONFIG } from "../ganttTimelineScale";

test("month timeline scale uses week columns so the header shows week numbers", () => {
  const month = GANTT_TIMELINE_SCALE_CONFIG.month;

  assert.equal(
    month.viewMode,
    ViewMode.Week,
    "Month zoom must map to ViewMode.Week (month + W## header bands)"
  );
  assert.ok(
    month.columnWidth > 0 && month.columnWidth < 200,
    "Week columns should be narrower than a full-month band"
  );
});

test("week and year scales keep day and year view modes", () => {
  assert.equal(GANTT_TIMELINE_SCALE_CONFIG.week.viewMode, ViewMode.Day);
  assert.equal(GANTT_TIMELINE_SCALE_CONFIG.year.viewMode, ViewMode.Year);
});
