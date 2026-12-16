/**
 * Guards against gantt-task-react sticky bar drag.
 * The library attaches mousemove/mouseup only to the chart SVG, so releasing
 * outside the SVG (or losing focus) leaves the bar glued to the cursor.
 */

export const GANTT_DRAG_CLICK_THRESHOLD_PX = 5;

export type GanttPointerReleaseAction =
  | "none"
  | "reset"
  | "reset-after-click";

export type GanttPointerReleaseInput = {
  sessionActive: boolean;
  releasedInsideChartSvg: boolean;
  movementPx: number;
  pointerCanceled?: boolean;
};

/** Decide whether a pointer release must remount/reset the Gantt chart. */
export function ganttPointerReleaseAction(
  input: GanttPointerReleaseInput
): GanttPointerReleaseAction {
  if (!input.sessionActive) return "none";
  if (input.pointerCanceled) return "reset";
  if (!input.releasedInsideChartSvg) return "reset";
  if (input.movementPx <= GANTT_DRAG_CLICK_THRESHOLD_PX) {
    return "reset-after-click";
  }
  return "none";
}

export function shouldCancelGanttDragOnKey(key: string): boolean {
  return key === "Escape" || key === "Esc";
}

/** True when pointer movement means hold-and-drag reschedule, not a click. */
export function isGanttBarDrag(movementPx: number): boolean {
  return movementPx > GANTT_DRAG_CLICK_THRESHOLD_PX;
}

/** Click opens the task card; a completed bar drag must not. */
export function shouldOpenTaskFromGanttClick(wasBarDrag: boolean): boolean {
  return !wasBarDrag;
}

const SVG_DRAG_TARGET_TAGS = new Set([
  "svg",
  "g",
  "path",
  "rect",
  "polygon",
  "polyline",
  "circle",
  "ellipse",
  "line",
  "text",
  "tspan",
]);

/** True when a pointer target is part of the Gantt chart SVG (not the task list). */
export function isGanttChartSvgTarget(
  tagName: string | null | undefined
): boolean {
  if (!tagName) return false;
  return SVG_DRAG_TARGET_TAGS.has(tagName.toLowerCase());
}

export function pointerMovementPx(
  startX: number,
  startY: number,
  endX: number,
  endY: number
): number {
  const dx = endX - startX;
  const dy = endY - startY;
  return Math.hypot(dx, dy);
}
