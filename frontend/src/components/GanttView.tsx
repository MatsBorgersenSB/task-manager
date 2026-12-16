"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FC,
} from "react";
import { Gantt, type Task as GanttTask } from "gantt-task-react";
import GanttTimelineScaleSelector from "@/components/tasks/GanttTimelineScaleSelector";
import {
  ganttPointerReleaseAction,
  isGanttBarDrag,
  isGanttChartSvgTarget,
  pointerMovementPx,
  shouldCancelGanttDragOnKey,
  shouldOpenTaskFromGanttClick,
} from "@/lib/tasks/ganttDragGuard";
import {
  GANTT_DATE_COLUMN_WIDTH,
  GANTT_DAYS_COLUMN_WIDTH,
  GANTT_NAME_COLUMN_WIDTH,
  buildGanttTasks,
  formatGanttDateInput,
  formatGanttTableDate,
  formatGanttTooltipDate,
  ganttTaskDurationDays,
  resolveGanttScheduleEdit,
  type GanttScheduleEditInput,
} from "@/lib/tasks/ganttTasks";
import {
  GANTT_TIMELINE_SCALE_CONFIG,
  ganttViewDateForScale,
  persistGanttTimelineScale,
  readGanttTimelineScale,
  type GanttTimelineScale,
} from "@/lib/tasks/ganttTimelineScale";
import { DUE_STATUS_LEGEND } from "@/lib/tasks/taskDates";
import { formatAreaCodeOnly } from "@/lib/tasks/areas";
import {
  getEffectivePredecessors,
  type EffectiveTaskBlocker,
} from "@/lib/tasks/dependencies";
import { taskDisplayId } from "@/lib/tasks/subtasks";
import type { Task } from "@/lib/tasks/types";
import type { TaskDependency } from "@/lib/templates/types";
import "gantt-task-react/dist/index.css";

type GanttViewProps = {
  /** Filtered main tasks (or a pre-built tree). */
  tasks: Task[];
  /**
   * Full project task list used to nest related subtasks under each main.
   * Required when `tasks` is mains-only (table expand state must not hide them).
   */
  allTasks?: Task[];
  dependencies?: TaskDependency[];
  onSelectTask?: (task: Task) => void;
  /** Persist Gantt From/To as From Date + To Date. */
  onScheduleChange?: (
    task: Task,
    startDate: string,
    endDate: string
  ) => void | Promise<void>;
  readOnly?: boolean;
};

const GANTT_LEGEND = [
  ...DUE_STATUS_LEGEND,
  { icon: "◆", label: "Milestone" },
  { icon: "🟣", label: "Critical" },
  { icon: "🔒", label: "Waiting on predecessor" },
] as const;

const GANTT_TODAY_COLOR = "rgba(16, 185, 129, 0.16)";
const GANTT_MILESTONE_COLOR = "#d97706";
const GANTT_MILESTONE_SELECTED_COLOR = "#b45309";

function CompactTaskListHeader({
  headerHeight,
  fontFamily,
  fontSize,
  rowWidth,
}: {
  headerHeight: number;
  rowWidth: string;
  fontFamily: string;
  fontSize: string;
}) {
  return (
    <div
      className="_3_ygE"
      style={{
        fontFamily,
        fontSize,
      }}
    >
      <div
        className="_1nBOt"
        style={{
          height: headerHeight - 2,
        }}
      >
        <div
          className="_WuQ0f px-2 font-semibold text-slate-700"
          style={{
            width: rowWidth,
            minWidth: rowWidth,
            maxWidth: rowWidth,
          }}
        >
          Name
        </div>
        <div
          className="_2eZzQ"
          style={{
            height: headerHeight * 0.5,
            marginTop: headerHeight * 0.2,
          }}
        />
        <div
          className="_WuQ0f px-2 font-semibold text-slate-700"
          style={{
            width: GANTT_DATE_COLUMN_WIDTH,
            minWidth: GANTT_DATE_COLUMN_WIDTH,
            maxWidth: GANTT_DATE_COLUMN_WIDTH,
          }}
        >
          From
        </div>
        <div
          className="_2eZzQ"
          style={{
            height: headerHeight * 0.5,
            marginTop: headerHeight * 0.25,
          }}
        />
        <div
          className="_WuQ0f px-2 font-semibold text-slate-700"
          style={{
            width: GANTT_DATE_COLUMN_WIDTH,
            minWidth: GANTT_DATE_COLUMN_WIDTH,
            maxWidth: GANTT_DATE_COLUMN_WIDTH,
          }}
        >
          To
        </div>
        <div
          className="_2eZzQ"
          style={{
            height: headerHeight * 0.5,
            marginTop: headerHeight * 0.25,
          }}
        />
        <div
          className="_WuQ0f px-2 text-center font-semibold text-slate-700"
          style={{
            width: GANTT_DAYS_COLUMN_WIDTH,
            minWidth: GANTT_DAYS_COLUMN_WIDTH,
            maxWidth: GANTT_DAYS_COLUMN_WIDTH,
          }}
        >
          Days
        </div>
      </div>
    </div>
  );
}

type EditingGanttCell = {
  taskId: string;
  field: "start" | "end" | "days";
} | null;

function CompactTaskListTable({
  rowHeight,
  rowWidth,
  tasks,
  fontFamily,
  fontSize,
  onExpanderClick,
  setSelectedTask,
  canEditSchedule = false,
  onEditTaskSchedule,
}: {
  rowHeight: number;
  rowWidth: string;
  fontFamily: string;
  fontSize: string;
  locale: string;
  tasks: GanttTask[];
  selectedTaskId: string;
  setSelectedTask: (taskId: string) => void;
  onExpanderClick: (task: GanttTask) => void;
  canEditSchedule?: boolean;
  onEditTaskSchedule?: (
    task: GanttTask,
    change: GanttScheduleEditInput
  ) => void | Promise<void>;
}) {
  const [editingCell, setEditingCell] = useState<EditingGanttCell>(null);
  const [draftValue, setDraftValue] = useState("");

  function startEditing(
    task: GanttTask,
    field: "start" | "end" | "days",
    initialValue: string
  ) {
    if (!canEditSchedule || !onEditTaskSchedule) return;
    setEditingCell({ taskId: task.id, field });
    setDraftValue(initialValue);
  }

  function cancelEditing() {
    setEditingCell(null);
    setDraftValue("");
  }

  async function commitDateEdit(
    task: GanttTask,
    field: "start" | "end",
    nextIso: string
  ) {
    setEditingCell(null);
    const trimmed = nextIso.trim();
    if (!trimmed || !onEditTaskSchedule) return;
    const currentIso =
      field === "start"
        ? formatGanttDateInput(task.start)
        : formatGanttDateInput(task.end);
    if (trimmed === currentIso) return;
    await onEditTaskSchedule(
      task,
      field === "start"
        ? { type: "start", startDate: trimmed }
        : { type: "end", endDate: trimmed }
    );
  }

  async function commitDaysEdit(task: GanttTask, rawDays: string) {
    setEditingCell(null);
    if (!onEditTaskSchedule) return;
    const parsed = Number.parseInt(rawDays.trim(), 10);
    if (!Number.isFinite(parsed) || parsed < 1) return;
    const currentDays = ganttTaskDurationDays(
      task.start,
      task.end,
      task.type === "milestone"
    );
    if (parsed === currentDays) return;
    await onEditTaskSchedule(task, { type: "days", days: parsed });
  }

  return (
    <div
      className="_3ZbQT"
      style={{
        fontFamily,
        fontSize,
      }}
    >
      {tasks.map((t) => {
        let expanderSymbol = "";
        if (t.hideChildren === false) {
          expanderSymbol = "▼";
        } else if (t.hideChildren === true) {
          expanderSymbol = "▶";
        }

        const isMilestone = t.type === "milestone";
        const rowEditable = canEditSchedule && Boolean(onEditTaskSchedule);
        const startIso = formatGanttDateInput(t.start);
        const endIso = formatGanttDateInput(t.end);
        const startText = formatGanttTableDate(t.start);
        const endText = formatGanttTableDate(t.end);
        const durationDays = ganttTaskDurationDays(
          t.start,
          t.end,
          isMilestone
        );

        const isEditingStart =
          editingCell?.taskId === t.id && editingCell.field === "start";
        const isEditingEnd =
          editingCell?.taskId === t.id && editingCell.field === "end";
        const isEditingDays =
          editingCell?.taskId === t.id && editingCell.field === "days";

        return (
          <div
            className="_34SS0"
            style={{ height: rowHeight }}
            key={`${t.id}row`}
          >
            <div
              className="_3lLk3 pr-2"
              style={{
                width: rowWidth,
                minWidth: rowWidth,
                maxWidth: rowWidth,
              }}
              title={t.name}
            >
              <div className="_nI1Xw items-center">
                <div
                  className={expanderSymbol ? "_2QjE6" : "_2TfEi"}
                  onClick={() => onExpanderClick(t)}
                >
                  {expanderSymbol}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedTask(t.id)}
                  className="truncate text-left hover:text-accent hover:underline"
                >
                  {t.name}
                </button>
              </div>
            </div>
            <div
              className="_3lLk3 px-1.5 text-xs text-slate-600 tabular-nums"
              style={{
                width: GANTT_DATE_COLUMN_WIDTH,
                minWidth: GANTT_DATE_COLUMN_WIDTH,
                maxWidth: GANTT_DATE_COLUMN_WIDTH,
              }}
            >
              {isEditingStart ? (
                <input
                  type="date"
                  autoFocus
                  aria-label={`From date for ${t.name}`}
                  value={draftValue}
                  onChange={(event) => {
                    const val = event.target.value;
                    setDraftValue(val);
                    if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
                      void commitDateEdit(t, "start", val);
                    }
                  }}
                  onBlur={() => void commitDateEdit(t, "start", draftValue)}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void commitDateEdit(t, "start", draftValue);
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      cancelEditing();
                    }
                  }}
                  className="w-full rounded border border-accent bg-white px-1 py-0.5 text-[11px] text-primary focus:outline-none"
                />
              ) : rowEditable ? (
                <button
                  type="button"
                  onClick={() => startEditing(t, "start", startIso)}
                  title="Click to edit From date"
                  className="w-full rounded border border-slate-200/80 bg-slate-50/60 px-1 py-0.5 text-left transition hover:border-accent/60 hover:bg-white hover:text-primary"
                >
                  {startText}
                </button>
              ) : (
                <span title={startText}>{startText}</span>
              )}
            </div>
            <div
              className="_3lLk3 px-1.5 text-xs text-slate-600 tabular-nums"
              style={{
                width: GANTT_DATE_COLUMN_WIDTH,
                minWidth: GANTT_DATE_COLUMN_WIDTH,
                maxWidth: GANTT_DATE_COLUMN_WIDTH,
              }}
            >
              {isEditingEnd ? (
                <input
                  type="date"
                  autoFocus
                  aria-label={`To date for ${t.name}`}
                  value={draftValue}
                  onChange={(event) => {
                    const val = event.target.value;
                    setDraftValue(val);
                    if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
                      void commitDateEdit(t, "end", val);
                    }
                  }}
                  onBlur={() => void commitDateEdit(t, "end", draftValue)}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void commitDateEdit(t, "end", draftValue);
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      cancelEditing();
                    }
                  }}
                  className="w-full rounded border border-accent bg-white px-1 py-0.5 text-[11px] text-primary focus:outline-none"
                />
              ) : rowEditable ? (
                <button
                  type="button"
                  onClick={() => startEditing(t, "end", endIso)}
                  title="Click to edit To date"
                  className="w-full rounded border border-slate-200/80 bg-slate-50/60 px-1 py-0.5 text-left transition hover:border-accent/60 hover:bg-white hover:text-primary"
                >
                  {endText}
                </button>
              ) : (
                <span title={endText}>{endText}</span>
              )}
            </div>
            <div
              className="_3lLk3 px-1 text-center text-xs font-medium text-slate-600 tabular-nums"
              style={{
                width: GANTT_DAYS_COLUMN_WIDTH,
                minWidth: GANTT_DAYS_COLUMN_WIDTH,
                maxWidth: GANTT_DAYS_COLUMN_WIDTH,
              }}
            >
              {isEditingDays ? (
                <input
                  type="number"
                  min={1}
                  step={1}
                  autoFocus
                  aria-label={`Duration in days for ${t.name}`}
                  value={draftValue}
                  onChange={(event) => setDraftValue(event.target.value)}
                  onBlur={() => void commitDaysEdit(t, draftValue)}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void commitDaysEdit(t, draftValue);
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      cancelEditing();
                    }
                  }}
                  className="w-full rounded border border-accent bg-white px-1 py-0.5 text-center text-[11px] text-primary focus:outline-none"
                />
              ) : rowEditable && !isMilestone ? (
                <button
                  type="button"
                  onClick={() => startEditing(t, "days", String(durationDays))}
                  title="Click to edit number of days"
                  className="w-full rounded border border-slate-200/80 bg-slate-50/60 px-1 py-0.5 text-center transition hover:border-accent/60 hover:bg-white hover:text-primary"
                >
                  {durationDays}
                </button>
              ) : (
                <span title={`${durationDays} day${durationDays === 1 ? "" : "s"}`}>
                  {durationDays}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function GanttTooltipContent({
  task,
  taskById,
  allTasks,
  dependencies,
}: {
  task: GanttTask;
  taskById: Map<string, Task>;
  allTasks: Task[];
  dependencies: TaskDependency[];
}) {
  const source = taskById.get(task.id);
  if (!source) return null;

  const issue = (source.Issue ?? "").trim() || `Task #${source.id}`;
  const displayNumber = taskDisplayId(source, allTasks);
  const area = formatAreaCodeOnly(source.areaCode) || "—";
  const status = (source.status ?? "").trim() || "—";
  const responsible = (source.Responsible ?? "").trim() || "—";
  const predecessors: EffectiveTaskBlocker[] = getEffectivePredecessors(
    source,
    allTasks,
    dependencies
  );
  const incompleteBlockers = predecessors.filter((b) => !b.isComplete);

  return (
    <div className="max-w-xs rounded-lg border border-gray-300 bg-white px-4 py-3 text-xs text-gray-900 shadow-[0_8px_20px_rgba(0,0,0,0.12)]">
      <p className="font-semibold text-primary">
        #{displayNumber} — {issue}
      </p>
      {source.is_milestone ? (
        <p className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-amber-700">
          Milestone
        </p>
      ) : null}
      {source.is_critical ? (
        <p className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-violet-700">
          Critical
        </p>
      ) : null}
      {incompleteBlockers.length > 0 ? (
        <div className="mt-1.5 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] text-amber-900">
          <p className="font-semibold">
            🔒 Cannot start until completed:
          </p>
          <ul className="mt-0.5 space-y-0.5">
            {incompleteBlockers.map((b) => (
              <li key={b.predecessor._uuid}>
                #{taskDisplayId(b.predecessor, allTasks)} —{" "}
                {(b.predecessor.Issue ?? "").trim() || "Untitled"}
                {b.inheritedFromTask
                  ? ` (via #${taskDisplayId(b.inheritedFromTask, allTasks)})`
                  : ""}
              </li>
            ))}
          </ul>
        </div>
      ) : predecessors.length > 0 ? (
        <div className="mt-1.5 rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] text-emerald-900">
          <p className="font-semibold">✓ Predecessors completed:</p>
          <ul className="mt-0.5 space-y-0.5">
            {predecessors.map((b) => (
              <li key={b.predecessor._uuid}>
                #{taskDisplayId(b.predecessor, allTasks)} —{" "}
                {(b.predecessor.Issue ?? "").trim() || "Untitled"}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <dl className="mt-2 space-y-1 text-muted">
        <div className="flex justify-between gap-4">
          <dt>Area</dt>
          <dd className="font-medium text-primary">{area}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt>Status</dt>
          <dd className="font-medium text-primary">{status}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt>Responsible</dt>
          <dd className="font-medium text-primary">{responsible}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt>From Date</dt>
          <dd className="font-medium text-primary">
            {formatGanttTooltipDate(
              source["Intervention Date"] ?? source.intervention_date
            )}
          </dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt>To Date</dt>
          <dd className="font-medium text-primary">
            {formatGanttTooltipDate(source["Date Due"])}
          </dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt>Completed</dt>
          <dd className="font-medium text-primary">
            {formatGanttTooltipDate(source["Date Completed"])}
          </dd>
        </div>
      </dl>
    </div>
  );
}

export default function GanttView({
  tasks,
  allTasks,
  dependencies = [],
  onSelectTask,
  onScheduleChange,
  readOnly = false,
}: GanttViewProps) {
  const [timelineScale, setTimelineScale] = useState<GanttTimelineScale>(() =>
    readGanttTimelineScale()
  );
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [collapsedProjectIds, setCollapsedProjectIds] = useState<Set<string>>(
    () => new Set()
  );
  /** Bumps to remount gantt-task-react and clear sticky SVG-only drag state. */
  const [interactionResetKey, setInteractionResetKey] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollRatioRef = useRef<number | null>(null);
  const dragSessionRef = useRef<{
    startX: number;
    startY: number;
    active: boolean;
    pointerId: number | null;
  } | null>(null);
  /** Last bar gesture was a hold-and-drag (not a click-to-open). */
  const lastBarGestureWasDragRef = useRef(false);
  const clickResetTimerRef = useRef<number | null>(null);

  const scaleConfig = GANTT_TIMELINE_SCALE_CONFIG[timelineScale];
  const viewDate = useMemo(
    () => ganttViewDateForScale(timelineScale),
    [timelineScale]
  );

  const hierarchySource = allTasks && allTasks.length > 0 ? allTasks : tasks;

  const { ganttTasks: builtGanttTasks, taskById } = useMemo(
    () => buildGanttTasks(tasks, dependencies, hierarchySource),
    [tasks, dependencies, hierarchySource]
  );

  const ganttTasks = useMemo(
    () =>
      builtGanttTasks.map((row) =>
        row.type === "project"
          ? {
              ...row,
              hideChildren: collapsedProjectIds.has(row.id),
            }
          : row
      ),
    [builtGanttTasks, collapsedProjectIds]
  );

  const hierarchySummary = useMemo(() => {
    const mains = ganttTasks.filter((row) => !row.project).length;
    const subs = ganttTasks.filter((row) => Boolean(row.project)).length;
    return { mains, subs };
  }, [ganttTasks]);

  const handleExpanderClick = useCallback((task: GanttTask) => {
    if (task.type !== "project") return;
    setCollapsedProjectIds((prev) => {
      const next = new Set(prev);
      if (next.has(task.id)) next.delete(task.id);
      else next.add(task.id);
      return next;
    });
  }, []);

  const TooltipContent = useMemo<
    FC<{
      task: GanttTask;
      fontSize: string;
      fontFamily: string;
    }> | undefined
  >(() => {
    function Tooltip(props: {
      task: GanttTask;
      fontSize: string;
      fontFamily: string;
    }) {
      return (
        <GanttTooltipContent
          task={props.task}
          taskById={taskById}
          allTasks={tasks}
          dependencies={dependencies}
        />
      );
    }
    return Tooltip;
  }, [dependencies, taskById, tasks]);

  const ganttHeight = Math.min(
    900,
    Math.max(320, ganttTasks.length * 48 + 88)
  );

  const captureScrollRatio = useCallback(() => {
    const container = scrollRef.current;
    if (!container) return;
    const maxScroll = container.scrollWidth - container.clientWidth;
    if (maxScroll > 0) {
      scrollRatioRef.current = container.scrollLeft / maxScroll;
    }
  }, []);

  const resetGanttInteraction = useCallback(() => {
    captureScrollRatio();
    setInteractionResetKey((key) => key + 1);
  }, [captureScrollRatio]);

  const handleScaleChange = useCallback(
    (next: GanttTimelineScale) => {
      captureScrollRatio();
      setTimelineScale(next);
      persistGanttTimelineScale(next);
    },
    [captureScrollRatio]
  );

  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;

    const clearClickResetTimer = () => {
      if (clickResetTimerRef.current != null) {
        window.clearTimeout(clickResetTimerRef.current);
        clickResetTimerRef.current = null;
      }
    };

    const releasePointerCapture = (pointerId: number | null) => {
      if (pointerId == null) return;
      const svgs = root.querySelectorAll("svg");
      for (const svg of svgs) {
        if (svg instanceof SVGElement && svg.hasPointerCapture?.(pointerId)) {
          try {
            svg.releasePointerCapture(pointerId);
          } catch {
            /* already released */
          }
        }
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target || !isGanttChartSvgTarget(target.tagName)) {
        // List / UI click — allow the next select/open.
        lastBarGestureWasDragRef.current = false;
        return;
      }
      const svg = target.closest("svg");
      if (!svg || !(svg instanceof SVGElement)) {
        lastBarGestureWasDragRef.current = false;
        return;
      }
      // Prefer the tall bars SVG, not the short calendar header strip.
      const svgHeight = svg.getBoundingClientRect().height;
      if (svgHeight < 80) {
        lastBarGestureWasDragRef.current = false;
        return;
      }

      clearClickResetTimer();
      lastBarGestureWasDragRef.current = false;
      dragSessionRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        active: true,
        pointerId: event.pointerId,
      };

      // Keep mouseup on the chart even if the cursor leaves the SVG, so
      // hold-and-drag can finish instead of sticking to the cursor.
      try {
        svg.setPointerCapture(event.pointerId);
      } catch {
        /* capture unsupported */
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session?.active) return;
      const movementPx = pointerMovementPx(
        session.startX,
        session.startY,
        event.clientX,
        event.clientY
      );
      if (isGanttBarDrag(movementPx)) {
        lastBarGestureWasDragRef.current = true;
      }
    };

    const endSession = (event: PointerEvent, pointerCanceled: boolean) => {
      const session = dragSessionRef.current;
      if (!session?.active) return;
      dragSessionRef.current = null;
      releasePointerCapture(session.pointerId);

      const barsSvg = [...root.querySelectorAll("svg")].find(
        (node) => node.getBoundingClientRect().height >= 80
      );
      const eventTarget = event.target as Node | null;
      const releasedInsideChartSvg = Boolean(
        barsSvg && eventTarget && barsSvg.contains(eventTarget)
      );
      const movementPx = pointerMovementPx(
        session.startX,
        session.startY,
        event.clientX,
        event.clientY
      );
      if (isGanttBarDrag(movementPx)) {
        lastBarGestureWasDragRef.current = true;
      }

      const action = ganttPointerReleaseAction({
        sessionActive: true,
        releasedInsideChartSvg,
        movementPx,
        pointerCanceled,
      });

      if (action === "none") return;

      if (action === "reset") {
        clearClickResetTimer();
        resetGanttInteraction();
        return;
      }

      // Click: let library onClick open the task card, then remount to clear
      // the move-on-mousedown residue that otherwise sticks the bar.
      clearClickResetTimer();
      clickResetTimerRef.current = window.setTimeout(() => {
        clickResetTimerRef.current = null;
        resetGanttInteraction();
      }, 50);
    };

    const onPointerUp = (event: PointerEvent) => endSession(event, false);
    const onPointerCancel = (event: PointerEvent) => endSession(event, true);

    const onKeyDown = (event: KeyboardEvent) => {
      if (!shouldCancelGanttDragOnKey(event.key)) return;
      const target = event.target as Element | null;
      if (
        target?.closest(
          "input, textarea, select, [contenteditable='true']"
        )
      ) {
        return;
      }
      event.preventDefault();
      const pointerId = dragSessionRef.current?.pointerId ?? null;
      dragSessionRef.current = null;
      lastBarGestureWasDragRef.current = true;
      releasePointerCapture(pointerId);
      clearClickResetTimer();
      resetGanttInteraction();
    };

    const onWindowCancel = () => {
      if (!dragSessionRef.current?.active) return;
      const pointerId = dragSessionRef.current.pointerId;
      dragSessionRef.current = null;
      lastBarGestureWasDragRef.current = true;
      releasePointerCapture(pointerId);
      clearClickResetTimer();
      resetGanttInteraction();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") onWindowCancel();
    };

    root.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("pointermove", onPointerMove);
    document.addEventListener("pointerup", onPointerUp);
    document.addEventListener("pointercancel", onPointerCancel);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onWindowCancel);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      clearClickResetTimer();
      root.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerup", onPointerUp);
      document.removeEventListener("pointercancel", onPointerCancel);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onWindowCancel);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [resetGanttInteraction, interactionResetKey]);

  const handleDateChange = useCallback(
    async (ganttTask: GanttTask): Promise<boolean> => {
      if (readOnly || !onScheduleChange) return false;
      if (ganttTask.type === "project") return false;

      const source = taskById.get(ganttTask.id);
      if (!source) return false;

      const startDate = formatGanttDateInput(ganttTask.start);
      let endDate = formatGanttDateInput(ganttTask.end);
      if (endDate <= startDate) {
        const next = new Date(ganttTask.start);
        next.setDate(next.getDate() + 1);
        endDate = formatGanttDateInput(next);
      }

      setScheduleError(null);
      try {
        await onScheduleChange(source, startDate, endDate);
        return true;
      } catch (err) {
        setScheduleError(
          err instanceof Error ? err.message : "Could not update From/To dates."
        );
        return false;
      }
    },
    [onScheduleChange, readOnly, taskById]
  );

  const canEditSchedule = Boolean(onScheduleChange) && !readOnly;

  const handleTableScheduleEdit = useCallback(
    async (ganttTask: GanttTask, change: GanttScheduleEditInput) => {
      if (!canEditSchedule || !onScheduleChange) return;
      const source = taskById.get(ganttTask.id);
      if (!source) return;

      const resolved = resolveGanttScheduleEdit(
        ganttTask.start,
        ganttTask.end,
        change
      );
      if (!resolved) return;

      setScheduleError(null);
      try {
        await onScheduleChange(source, resolved.startDate, resolved.endDate);
      } catch (err) {
        setScheduleError(
          err instanceof Error ? err.message : "Could not update schedule."
        );
      }
    },
    [canEditSchedule, onScheduleChange, taskById]
  );

  const TaskListTableComponent = useMemo<
    FC<{
      rowHeight: number;
      rowWidth: string;
      fontFamily: string;
      fontSize: string;
      locale: string;
      tasks: GanttTask[];
      selectedTaskId: string;
      setSelectedTask: (taskId: string) => void;
      onExpanderClick: (task: GanttTask) => void;
    }>
  >(() => {
    function Table(props: {
      rowHeight: number;
      rowWidth: string;
      fontFamily: string;
      fontSize: string;
      locale: string;
      tasks: GanttTask[];
      selectedTaskId: string;
      setSelectedTask: (taskId: string) => void;
      onExpanderClick: (task: GanttTask) => void;
    }) {
      return (
        <CompactTaskListTable
          {...props}
          canEditSchedule={canEditSchedule}
          onEditTaskSchedule={handleTableScheduleEdit}
        />
      );
    }
    return Table;
  }, [canEditSchedule, handleTableScheduleEdit]);

  useLayoutEffect(() => {
    const ratio = scrollRatioRef.current;
    if (ratio == null) return;

    const container = scrollRef.current;
    scrollRatioRef.current = null;
    if (!container) return;

    requestAnimationFrame(() => {
      const maxScroll = container.scrollWidth - container.clientWidth;
      if (maxScroll > 0) {
        container.scrollLeft = ratio * maxScroll;
      }
    });
  }, [timelineScale, ganttTasks.length, interactionResetKey]);

  if (tasks.length === 0) {
    return (
      <p className="px-6 py-12 text-center text-sm text-muted print:hidden">
        No tasks available for current filters.
      </p>
    );
  }

  return (
    <div className="task-gantt px-4 pb-6 pt-2 print:hidden">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3 gap-y-2">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-xs font-medium text-primary/80">
            {hierarchySummary.mains} main task
            {hierarchySummary.mains === 1 ? "" : "s"}
            {hierarchySummary.subs > 0
              ? ` · ${hierarchySummary.subs} subtask${
                  hierarchySummary.subs === 1 ? "" : "s"
                }`
              : " · no subtasks in this filter"}
          </p>
          <div
            className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted"
            aria-label="Gantt legend"
          >
            <span className="font-semibold text-primary/80">Legend</span>
            {GANTT_LEGEND.map(({ icon, label }) => (
              <span key={label} className="inline-flex items-center gap-1">
                <span aria-hidden>{icon}</span>
                {label}
              </span>
            ))}
            {canEditSchedule ? (
              <span className="text-primary/70">
                Click a bar to open the card · hold and drag to move · Esc
                cancels · Ctrl+Z undoes
              </span>
            ) : (
              <span className="text-primary/70">Click a bar to open the card</span>
            )}
          </div>
        </div>

        <GanttTimelineScaleSelector
          value={timelineScale}
          onChange={handleScaleChange}
        />
      </div>

      {scheduleError ? (
        <p className="mb-2 text-xs text-red-600">{scheduleError}</p>
      ) : null}

      <div
        ref={scrollRef}
        className="overflow-x-auto scroll-smooth rounded-lg border border-border bg-white shadow-sm"
      >
        <div className="min-w-[720px]">
          <Gantt
            key={`${timelineScale}-${interactionResetKey}`}
            tasks={ganttTasks}
            viewMode={scaleConfig.viewMode}
            viewDate={viewDate}
            locale="en-GB"
            listCellWidth={GANTT_NAME_COLUMN_WIDTH}
            TaskListHeader={CompactTaskListHeader}
            TaskListTable={TaskListTableComponent}
            columnWidth={scaleConfig.columnWidth}
            headerHeight={scaleConfig.headerHeight}
            rowHeight={48}
            ganttHeight={ganttHeight}
            barCornerRadius={4}
            barFill={68}
            arrowColor="#b45309"
            arrowIndent={18}
            todayColor={GANTT_TODAY_COLOR}
            milestoneBackgroundColor={GANTT_MILESTONE_COLOR}
            milestoneBackgroundSelectedColor={GANTT_MILESTONE_SELECTED_COLOR}
            TooltipContent={TooltipContent}
            onExpanderClick={handleExpanderClick}
            onClick={(ganttTask) => {
              // Click opens the right-side task card; hold-and-drag must not.
              if (
                !shouldOpenTaskFromGanttClick(lastBarGestureWasDragRef.current)
              ) {
                return;
              }
              const source = taskById.get(ganttTask.id);
              if (source) onSelectTask?.(source);
            }}
            onSelect={(ganttTask, isSelected) => {
              // Name-list select opens the card; bar-drag select must not.
              if (!isSelected) return;
              if (
                !shouldOpenTaskFromGanttClick(lastBarGestureWasDragRef.current)
              ) {
                return;
              }
              const source = taskById.get(ganttTask.id);
              if (source) onSelectTask?.(source);
            }}
            onDateChange={
              canEditSchedule ? (task) => handleDateChange(task) : () => false
            }
            onProgressChange={() => false}
            onDelete={() => false}
          />
        </div>
      </div>
    </div>
  );
}
