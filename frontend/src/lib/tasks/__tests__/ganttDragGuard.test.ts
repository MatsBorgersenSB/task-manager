import assert from "node:assert/strict";
import test from "node:test";
import {
  GANTT_DRAG_CLICK_THRESHOLD_PX,
  ganttPointerReleaseAction,
  isGanttBarDrag,
  isGanttChartSvgTarget,
  shouldCancelGanttDragOnKey,
  shouldOpenTaskFromGanttClick,
} from "../ganttDragGuard";

test("pointer release outside the chart SVG must reset sticky drag state", () => {
  assert.equal(
    ganttPointerReleaseAction({
      sessionActive: true,
      releasedInsideChartSvg: false,
      movementPx: 12,
    }),
    "reset"
  );
});

test("pointer cancel always resets an active gantt drag session", () => {
  assert.equal(
    ganttPointerReleaseAction({
      sessionActive: true,
      releasedInsideChartSvg: true,
      movementPx: 2,
      pointerCanceled: true,
    }),
    "reset"
  );
});

test("small movement released inside SVG is a click and still resets to clear library move start", () => {
  assert.ok(GANTT_DRAG_CLICK_THRESHOLD_PX >= 4);
  assert.equal(
    ganttPointerReleaseAction({
      sessionActive: true,
      releasedInsideChartSvg: true,
      movementPx: 2,
    }),
    "reset-after-click"
  );
});

test("real drag released inside SVG is left to the library so the bar can move", () => {
  assert.equal(
    ganttPointerReleaseAction({
      sessionActive: true,
      releasedInsideChartSvg: true,
      movementPx: 24,
    }),
    "none"
  );
});

test("hold-and-drag is detected once movement passes the click threshold", () => {
  assert.equal(isGanttBarDrag(0), false);
  assert.equal(isGanttBarDrag(GANTT_DRAG_CLICK_THRESHOLD_PX), false);
  assert.equal(isGanttBarDrag(GANTT_DRAG_CLICK_THRESHOLD_PX + 1), true);
});

test("task card opens on click, not after a bar drag", () => {
  assert.equal(shouldOpenTaskFromGanttClick(false), true);
  assert.equal(shouldOpenTaskFromGanttClick(true), false);
});

test("Escape cancels sticky or in-progress gantt bar drag", () => {
  assert.equal(shouldCancelGanttDragOnKey("Escape"), true);
  assert.equal(shouldCancelGanttDragOnKey("Esc"), true);
  assert.equal(shouldCancelGanttDragOnKey("Enter"), false);
});

test("only SVG chart targets start a gantt drag session", () => {
  assert.equal(isGanttChartSvgTarget("svg"), true);
  assert.equal(isGanttChartSvgTarget("path"), true);
  assert.equal(isGanttChartSvgTarget("rect"), true);
  assert.equal(isGanttChartSvgTarget("DIV"), false);
  assert.equal(isGanttChartSvgTarget(null), false);
});
