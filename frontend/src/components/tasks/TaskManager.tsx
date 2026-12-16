"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import AppShell from "@/components/AppShell";
import { FullscreenOverlayProvider } from "@/contexts/FullscreenOverlayContext";
import {
  InlineEditableDate,
  InlineEditableSelect,
  InlineEditableText,
  type SyncStatus,
} from "@/components/tasks/InlineEditableCell";
import SbOwnerPills from "@/components/tasks/SbOwnerPills";
import TaskImportModal from "@/components/tasks/TaskImportModal";
import TaskLinksCell from "@/components/tasks/TaskLinksCell";
import LinksEditorModal from "@/components/shared/LinksEditorModal";
import TaskTableHeader, { cycleColumnSort } from "@/components/tasks/TaskTableHeader";
import AreaGroupHeaderRow from "@/components/tasks/AreaGroupHeaderRow";
import TaskWorkspaceFocusBar from "@/components/tasks/TaskWorkspaceFocusBar";
import TaskWorkspaceToolbar from "@/components/tasks/TaskWorkspaceToolbar";
import CalendarView, {
  CALENDAR_DATE_MODE_LABELS,
  type CalendarDateMode,
} from "@/components/tasks/CalendarView";
import GanttView from "@/components/GanttView";
import BoardView from "@/components/tasks/BoardView";
import ChartsView from "@/components/tasks/ChartsView";
import ClampedComment from "@/components/tasks/ClampedComment";
import ClampedTableText from "@/components/tasks/ClampedTableText";
import TaskPanel from "@/components/tasks/TaskPanel";
import ParentTaskPickerModal, {
  type ParentTaskPickerMode,
} from "@/components/tasks/ParentTaskPickerModal";
import ActionUndoToast from "@/components/tasks/ActionUndoToast";
import TaskRowContextMenu, {
  type TaskRowContextMenuState,
} from "@/components/tasks/TaskRowContextMenu";
import ConfirmDialog from "@/components/ConfirmDialog";
import ProjectToolbar from "@/components/projects/ProjectToolbar";
import ProjectBlueprintView from "@/components/projects/ProjectBlueprintView";
import CreateProjectWizard from "@/components/projects/CreateProjectWizard";
import ProjectWorkspaceBar from "@/components/projects/ProjectWorkspaceBar";
import ArchivedReadOnlyBanner from "@/components/projects/ArchivedReadOnlyBanner";
import ProjectKpiBar from "@/components/projects/ProjectKpiBar";
import ProjectDetailsPanel from "@/components/projects/ProjectDetailsPanel";
import ViewModeSwitch from "@/components/tasks/ViewModeSwitch";
import FloatingBulkActionBar from "@/components/tasks/FloatingBulkActionBar";
import KeyboardShortcutsModal from "@/components/tasks/KeyboardShortcutsModal";
import TableQuickAddRow from "@/components/tasks/TableQuickAddRow";
import ChatAssistant from "@/components/ChatAssistant";
import {
  buildActiveFilterChips,
  removeFilterChip,
} from "@/lib/tasks/activeFilterChips";
import {
  ClientViewModeBanner,
  NoProjectSelectedState,
  NoTasksYetState,
  ProjectWorkflowBanner,
  SummaryFilterBanner,
} from "@/components/tasks/TaskManagerGuidance";
import { useProjectManagement } from "@/hooks/useProjectManagement";
import {
  CLIENT_STATUS_FILTER_ALL,
  CLIENT_STATUS_OPTIONS,
  PRIORITY_FILTER_OPTIONS,
  SB_PRIORITY_OPTIONS,
  SB_STATUS_OPTIONS,
} from "@/lib/tasks/constants";
import {
  areaFilterSummaryLabel,
  formatAreaTableTooltip,
  formatAreaCodeOnly,
  type Area,
} from "@/lib/tasks/areas";
import { fetchAreas } from "@/lib/tasks/areasApi";
import {
  BULK_UPDATE_CHUNK_SIZE,
  createTask,
  deleteTasksApi,
  fetchAppUsers,
  fetchTasks,
  renumberProjectTasksApi,
  saveExecutionRanks,
  updateTask,
  updateTasksBulk,
} from "@/lib/tasks/api";
import { logSingleTaskFieldChange, logTaskEvent } from "@/lib/tasks/activityLogging";
import {
  applyScheduleShift,
  planDependentSuccessorsShift,
  planSubtaskDueDateShift,
} from "@/lib/tasks/cascadeDueDates";
import {
  boardMovePayload,
  type BoardGroupBy,
} from "@/lib/tasks/boardBuckets";
import {
  createProjectBucket,
  ensureDefaultBoardMeta,
} from "@/lib/tasks/boardApi";
import type {
  ProjectBoardLabel,
  ProjectBucket,
} from "@/lib/tasks/boardMeta";
import {
  canStartTaskWithDependencies,
  formatBlockedBySummary,
  getEffectiveBlockingPredecessors,
  isStartedOrCompletedStatus,
  validateTaskDependencyLink,
} from "@/lib/tasks/dependencies";
import {
  compareExecutionOrder,
  executionReorderBlockedReason,
  isClosedForSequence,
  planSiblingMove,
  planSiblingReorder,
} from "@/lib/tasks/executionOrder";
import {
  deleteProjectTaskDependency,
  fetchProjectDependencies,
  upsertProjectTaskDependency,
} from "@/lib/templates/api";
import type { TaskDependency } from "@/lib/templates/types";
import { setTaskActorEmail } from "@/lib/tasks/actorEmail";
import type {
  AppUser,
  Task,
  TaskFilters,
  TaskLink,
  TaskPayload,
  TaskViewMode,
} from "@/lib/tasks/types";
import {
  extractSbOwners,
  filterAndSortTasks,
  normalizeDateInput,
  parseSbOwners,
  priorityBadgeClass,
  sbPriorityBadgeClass,
  visibilityBadgeClass,
  visibilityBadgeLabel,
} from "@/lib/tasks/utils";
import { buildFilterSummary } from "@/lib/tasks/export";
import {
  isRecentTask,
} from "@/lib/tasks/recentTasks";
import {
  getSubtaskProgressForTask,
  isSubtaskComplete,
  subtaskProgressBarClass,
  subtaskProgressColorClass,
  subtaskProgressLabel,
  subtaskProgressPercent,
  validateAssignParent,
  canMoveTaskToSubtask,
  canReparentSubtask,
  flattenVisibleHierarchy,
  hierarchyExpandIds,
  listBulkParentCandidates,
  listParentTaskCandidates,
  taskDepth,
  taskDisplayId,
  taskHierarchyLabel,
} from "@/lib/tasks/subtasks";
import {
  mainTaskTitleClass,
  milestoneBadgeClass,
  subtaskIndentClass,
  subtaskIndentStyle,
  subtaskTitleClass,
  subtaskTreeMarker,
} from "@/lib/tasks/hierarchyDisplay";
import {
  undoMessageBulk,
  undoMessageConvert,
  undoMessagePromote,
  undoMessageReparent,
} from "@/lib/tasks/hierarchyUndoMessages";
import {
  deleteUndoMessage,
  deleteUndoTitle,
  ganttScheduleUndoMessage,
  ganttScheduleUndoTitle,
  shouldOfferGanttScheduleUndo,
} from "@/lib/tasks/actionUndo";
import { resolveKeyboardCommand } from "@/lib/tasks/draftHistory";
import { projectDetailsBelowTableClasses } from "@/lib/tasks/tableViewportLayout";
import {
  createInlineUndoStack,
  popInlineRedo,
  popInlineUndo,
  pushInlineUndo,
  type InlineUndoStack,
} from "@/lib/tasks/inlineUndoStack";
import {
  dueStatusClassName,
  dueStatusIcon,
  getTaskDueStatus,
  taskRowHighlightClass,
  todayIso,
} from "@/lib/tasks/taskDates";
import { computeProjectTaskStats, isClientActivityTask, isTaskComplete } from "@/lib/tasks/projectStats";
import { computeAttentionStats, taskNeedsAttention } from "@/lib/tasks/attentionStats";
import { fetchWaitingForResponseTaskIds } from "@/lib/tasks/commentAttention";
import {
  currentUserHandle,
  filterTasksForUser,
} from "@/lib/tasks/myTasks";
import { scanDueDateNotifications } from "@/lib/tasks/notifications";
import {
  reopenFieldsForSbStatus,
  sbStatusChangeRequiresPredecessorCheck,
} from "@/lib/tasks/sbStatusReopen";
import { notifyTaskFieldChange, notifyProjectFeedEvent } from "@/lib/tasks/taskNotifications";
import {
  isUnacknowledgedClientTask,
  resolveActiveSummaryFilter,
  shouldShowSummaryFilterBanner,
  summaryFilterPatch,
  type SummaryFilterKey,
} from "@/lib/tasks/summaryFilters";
import {
  fieldLabel,
  isClampedTableColumn,
  type TableColumnDef,
} from "@/lib/tasks/labels";
import { useTaskColumnLayout } from "@/hooks/useTaskColumnLayout";
import {
  isCenterAlignedTableColumn,
  tableColumnCellAlignClass,
} from "@/lib/tasks/tableColumnAlignment";
import {
  readShowOptionalColumns,
  persistShowOptionalColumns,
  readShowClientColumns,
  persistShowClientColumns,
} from "@/lib/tasks/tableColumnOptions";
import { persistShowClientPanelFields } from "@/lib/tasks/panelFields";
import { updateProjectLinks } from "@/lib/projects/api";
import { useTableScrollMaxHeight } from "@/hooks/useTableScrollMaxHeight";
import { useTableCellNavigation } from "@/hooks/useTableCellNavigation";
import { useTaskTableColumnWidths } from "@/hooks/useTaskTableColumnWidths";
import { columnWidthStorageKey } from "@/lib/tasks/columnWidthStorage";
import { useFullscreen } from "@/hooks/useFullscreen";
import { useActionUndo } from "@/hooks/useActionUndo";
import { useTaskFocusMode, isEditableTarget } from "@/lib/tasks/taskFocusMode";
import {
  persistGroupByArea,
  readGroupByArea,
} from "@/lib/tasks/areaGroupingStorage";
import { buildTableDisplayRows } from "@/lib/tasks/areaTableGroups";
import { ui } from "@/lib/ui/classes";
import {
  isAdmin as userIsAdmin,
  isInternal as userHasInternalRole,
} from "@/lib/roles";
import { isProjectReadOnly } from "@/lib/projects/lifecycle";
import { viewModeDescription, viewModeLabel } from "@/lib/viewAccess";

type TaskManagerProps = {
  mode: TaskViewMode;
  title?: string;
  subtitle?: string;
  userEmail?: string;
  userRole?: string;
  backHref?: string;
  initialProjectId?: string;
  initialTaskId?: string;
};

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

const SB_OWNERS_FILTER_STORAGE_KEY = "task-filter-sb-owners";

function readStoredSbOwners(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(SB_OWNERS_FILTER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

const TABLE_WRAP_TEXT_STYLE = { lineHeight: "1.4" } as const;

function renderWrapTextCell(value: string, centered = false) {
  return (
    <span
      className={`block whitespace-normal break-words${centered ? " text-center" : ""}`}
      style={TABLE_WRAP_TEXT_STYLE}
    >
      {value}
    </span>
  );
}

const INLINE_EDIT_IDS = new Set(["issue", "sb_status", "priority", "date_due"]);

function inlineSaveKey(taskId: string, field: string): string {
  return `${taskId}-${field}`;
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

type TaskDisplayLayout =
  | "table"
  | "board"
  | "charts"
  | "schedule"
  | "calendar"
  | "gantt"
  | "blueprint";

export default function TaskManager({
  mode,
  title: titleProp,
  subtitle,
  userEmail,
  userRole,
  backHref,
  initialProjectId,
  initialTaskId,
}: TaskManagerProps) {
  const isInternalMode = mode === "internal";
  const canUseInternalTools = userHasInternalRole(userRole);
  const showInternalAdmin = canUseInternalTools && isInternalMode;
  const userAdmin = userIsAdmin(userRole);

  // Keep actor email available for client writes even when auth.getUser()/getSession()
  // omit email (server page already verified the session).
  setTaskActorEmail(userEmail);
  useEffect(() => {
    setTaskActorEmail(userEmail);
    return () => setTaskActorEmail(null);
  }, [userEmail]);

  const {
    projects,
    selectedProject,
    selectedProjectId,
    projectsLoading,
    projectActionError,
    createProjectOpen,
    setCreateProjectOpen,
    createProjectLoading,
    createProjectError,
    handleCreateFromWizard,
    setProjectActionError,
    loadProjects,
    handleSelectProject,
    handleShareProject,
    shareProjectLoading,
    handleInviteUser,
    inviteProjectLoading,
    updateProjectInList,
  } = useProjectManagement({
    isInternal: canUseInternalTools,
    initialProjectId,
    repairOrphans: showInternalAdmin,
    autoLoad: false,
    createDefaultIfEmpty: false,
    sharedOnly: !isInternalMode,
  });

  const projectReadOnly = isProjectReadOnly(selectedProject?.project_status);
  const isProjectShared = selectedProject
    ? Boolean(selectedProject.is_shared)
    : true;

  const [allTasks, setAllTasks] = useState<Task[]>([]);
  const [expandedParentIds, setExpandedParentIds] = useState<Set<string>>(
    () => new Set()
  );
  const [areas, setAreas] = useState<Area[]>([]);
  const [users, setUsers] = useState<AppUser[]>([]);
  const [filters, setFilters] = useState<TaskFilters>(() => ({
    ...EMPTY_FILTERS,
    sbOwners: readStoredSbOwners(),
  }));
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [taskActionError, setTaskActionError] = useState<string | null>(null);
  const [panelTask, setPanelTask] = useState<Task | null | undefined>(undefined);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkStatusValue, setBulkStatusValue] = useState("");
  const [bulkPriorityValue, setBulkPriorityValue] = useState("");
  const [bulkApplying, setBulkApplying] = useState(false);
  const [bulkProgressCompleted, setBulkProgressCompleted] = useState(0);
  const [bulkProgressTotal, setBulkProgressTotal] = useState(0);
  const [bulkDeleteConfirmOpen, setBulkDeleteConfirmOpen] = useState(false);
  const [renumberConfirmOpen, setRenumberConfirmOpen] = useState(false);
  const [bulkActionError, setBulkActionError] = useState<string | null>(null);
  const [hoveredOwner, setHoveredOwner] = useState<string | null>(null);
  const [lockedOwner, setLockedOwner] = useState<string | null>(null);
  const [linkModalTask, setLinkModalTask] = useState<Task | null>(null);
  const [linksSaving, setLinksSaving] = useState(false);
  const [projectLinksModalOpen, setProjectLinksModalOpen] = useState(false);
  const [projectLinksSaving, setProjectLinksSaving] = useState(false);
  const {
    showOptionalColumns,
    setShowOptionalColumns,
    showClientColumns,
    setShowClientColumns,
    columnLayout,
    orderedTableColumns,
    tableColumns,
    columnGroupSegments,
    handleMoveColumn,
    handleToggleColumnGroup,
    handleAssignColumnGroup,
    handleAddColumnGroup,
    handleRemoveColumnGroup,
    handleResetColumnLayout,
    handleApplyColumnPreset,
  } = useTaskColumnLayout(mode, { isProjectShared });
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState(false);
  const [viewMode, setViewMode] = useState<TaskDisplayLayout>("table");
  const [projectBuckets, setProjectBuckets] = useState<ProjectBucket[]>([]);
  const [projectLabels, setProjectLabels] = useState<ProjectBoardLabel[]>([]);
  const [projectDependencies, setProjectDependencies] = useState<TaskDependency[]>(
    []
  );
  const [calendarDateMode, setCalendarDateMode] =
    useState<CalendarDateMode>("due");
  const [showRecentOnly, setShowRecentOnly] = useState(false);
  const [clientActivityOnly, setClientActivityOnly] = useState(false);
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [waitingOnly, setWaitingOnly] = useState(false);
  const [myTasksOnly, setMyTasksOnly] = useState(false);
  const [unacknowledgedOnly, setUnacknowledgedOnly] = useState(false);
  const [sequenceMode, setSequenceMode] = useState(false);
  const [sequenceError, setSequenceError] = useState<string | null>(null);
  const [waitingTaskIds, setWaitingTaskIds] = useState<Set<string>>(() => new Set());
  const [summaryFilter, setSummaryFilter] = useState<SummaryFilterKey | null>(
    null
  );
  const [groupByArea, setGroupByArea] = useState(false);
  const [collapsedAreaGroups, setCollapsedAreaGroups] = useState<Set<string>>(
    () => new Set()
  );
  const [contextMenu, setContextMenu] = useState<TaskRowContextMenuState>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerMode, setPickerMode] = useState<ParentTaskPickerMode>("convert");
  const [pickerTask, setPickerTask] = useState<Task | null>(null);
  const [pickerTasks, setPickerTasks] = useState<Task[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [dragConfirm, setDragConfirm] = useState<{
    task: Task;
    parent: Task;
  } | null>(null);
  const [dragMoveError, setDragMoveError] = useState<string | null>(null);
  const draggedTaskRef = useRef<Task | null>(null);
  const [savingMap, setSavingMap] = useState<Record<string, SyncStatus>>({});
  const updateVersionRef = useRef<Record<string, number>>({});
  const allTasksRef = useRef<Task[]>([]);
  const scheduleMirrorRef = useRef<Task[] | null>(null);
  const dueShiftBaselineRef = useRef<Record<string, string | undefined>>({});
  const dueShiftTargetRef = useRef<Record<string, string>>({});
  const dueShiftChainRef = useRef<Record<string, Promise<void>>>({});
  const saveStatusTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const selectAllRef = useRef<HTMLInputElement>(null);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const fullscreenRef = useRef<HTMLDivElement>(null);
  const [fullscreenOverlayElement, setFullscreenOverlayElement] =
    useState<HTMLDivElement | null>(null);
  const { focusMode, setFocusMode, toggleFocusMode } = useTaskFocusMode();

  useEffect(() => {
    setGroupByArea(readGroupByArea());
  }, []);

  useEffect(() => {
    allTasksRef.current = allTasks;
    scheduleMirrorRef.current = null;
  }, [allTasks]);
  const {
    action: undoAction,
    undoing,
    pushUndo,
    undo: performActionUndo,
    dismiss: dismissUndo,
  } = useActionUndo();
  const inlineUndoRef = useRef<InlineUndoStack>(createInlineUndoStack());
  useEffect(() => {
    inlineUndoRef.current = createInlineUndoStack();
  }, [selectedProjectId]);
  const { isFullscreen, exitFullscreen, toggleFullscreen } =
    useFullscreen(fullscreenRef);
  const userHandle = useMemo(() => currentUserHandle(userEmail), [userEmail]);
  const dueAlertsScannedRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      for (const timer of Object.values(saveStatusTimersRef.current)) {
        clearTimeout(timer);
      }
    };
  }, []);

  const scheduleInlineSaveStatusClear = useCallback((key: string, delay = 1000) => {
    const existing = saveStatusTimersRef.current[key];
    if (existing) clearTimeout(existing);
    saveStatusTimersRef.current[key] = setTimeout(() => {
      setSavingMap((prev) => {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });
      delete saveStatusTimersRef.current[key];
    }, delay);
  }, []);

  const loadTasks = useCallback(
    async (projectIdOverride?: string | null) => {
      const effectiveProjectId =
        projectIdOverride !== undefined ? projectIdOverride : selectedProjectId;
      setLoading(true);
      setLoadError(null);
      try {
        const tasks = await fetchTasks(mode, effectiveProjectId);
        setAllTasks(tasks);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : "Failed to load tasks.");
      } finally {
        setLoading(false);
      }
    },
    [mode, selectedProjectId]
  );

  useEffect(() => {
    async function loadAreas() {
      try {
        const data = await fetchAreas();
        setAreas(data || []);
      } catch (err) {
        console.error("Failed to load areas:", err);
        setAreas([]);
      }
    }
    void loadAreas();
  }, []);

  const loadUsers = useCallback(async () => {
    if (!isInternalMode) return;
    try {
      const next = await fetchAppUsers();
      setUsers(next);
      if (next.length === 0) {
        console.warn("SB Owners: no admin/internal profiles returned.");
      }
    } catch (err) {
      console.error("Failed to load SB users:", err);
      setUsers([]);
    }
  }, [isInternalMode]);

  useEffect(() => {
    async function init() {
      await loadProjects();
      void loadUsers();
    }

    void init();
  }, [loadProjects, loadUsers]);

  useEffect(() => {
    if (projectsLoading) return;
    void loadTasks(selectedProjectId);
  }, [projectsLoading, selectedProjectId, loadTasks]);

  useEffect(() => {
    if (!selectedProjectId || isInternalMode) return;
    void notifyProjectFeedEvent({
      projectId: selectedProjectId,
      eventType: "client_project_viewed",
      summary: "Client viewed project",
      clientVisible: true,
      users,
    });
  }, [selectedProjectId, isInternalMode, users]);

  const canCreateTasks =
    Boolean(selectedProjectId) && !projectsLoading && !projectReadOnly;

  useEffect(() => {
    if (!isInternalMode) return;
    window.localStorage.setItem(
      SB_OWNERS_FILTER_STORAGE_KEY,
      JSON.stringify(filters.sbOwners)
    );
  }, [filters.sbOwners, isInternalMode]);

  const legacyClientTaskView =
    !isInternalMode &&
    !canUseInternalTools &&
    projects.length === 0 &&
    !projectsLoading;

  const projectTasks = useMemo(() => {
    if (legacyClientTaskView) {
      return allTasks;
    }
    if (!selectedProjectId) return [];
    return allTasks.filter((task) => task.project_id === selectedProjectId);
  }, [allTasks, selectedProjectId, legacyClientTaskView]);

  const mainTasks = useMemo(
    () => projectTasks.filter((task) => !task.parent_task_id),
    [projectTasks]
  );

  const projectStats = useMemo(
    () => computeProjectTaskStats(projectTasks),
    [projectTasks]
  );

  const attentionStats = useMemo(
    () => computeAttentionStats(projectTasks, waitingTaskIds),
    [projectTasks, waitingTaskIds]
  );

  useEffect(() => {
    if (!selectedProjectId || !isInternalMode) {
      setWaitingTaskIds(new Set());
      return;
    }

    const taskIds = projectTasks.map((task) => task._uuid);
    void fetchWaitingForResponseTaskIds(taskIds).then(setWaitingTaskIds);
  }, [selectedProjectId, isInternalMode, projectTasks]);

  useEffect(() => {
    if (!selectedProjectId) {
      setProjectBuckets([]);
      setProjectLabels([]);
      setProjectDependencies([]);
      return;
    }
    let cancelled = false;
    void ensureDefaultBoardMeta(selectedProjectId)
      .then(({ buckets, labels }) => {
        if (!cancelled) {
          setProjectBuckets(buckets);
          setProjectLabels(labels);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setProjectBuckets([]);
          setProjectLabels([]);
        }
      });
    void fetchProjectDependencies(selectedProjectId)
      .then((deps) => {
        if (!cancelled) {
          setProjectDependencies(deps);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setProjectDependencies([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedProjectId]);

  const handleAddDependency = useCallback(
    async (predecessorTaskId: string, successorTaskId: string) => {
      if (!selectedProjectId) {
        throw new Error("Select a project before adding dependencies.");
      }
      validateTaskDependencyLink(
        predecessorTaskId,
        successorTaskId,
        projectTasks,
        projectDependencies
      );
      const created = await upsertProjectTaskDependency(
        selectedProjectId,
        predecessorTaskId,
        successorTaskId,
        "FS",
        0
      );
      setProjectDependencies((prev) => {
        const filtered = prev.filter(
          (d) =>
            !(
              d.predecessor_task_id === predecessorTaskId &&
              d.successor_task_id === successorTaskId
            ) && d.id !== created.id
        );
        return [...filtered, created];
      });
    },
    [projectDependencies, projectTasks, selectedProjectId]
  );

  const handleRemoveDependency = useCallback(async (dependencyId: string) => {
    await deleteProjectTaskDependency(dependencyId);
    setProjectDependencies((prev) =>
      prev.filter((d) => d.id !== dependencyId)
    );
  }, []);

  useEffect(() => {
    if (!selectedProjectId || !isInternalMode || users.length === 0 || loading) {
      return;
    }
    if (dueAlertsScannedRef.current === selectedProjectId) {
      return;
    }
    dueAlertsScannedRef.current = selectedProjectId;
    void scanDueDateNotifications({
      projectId: selectedProjectId,
      tasks: projectTasks,
      users,
    });
  }, [selectedProjectId, isInternalMode, users, loading, projectTasks]);

  useEffect(() => {
    if (!initialTaskId || loading || allTasks.length === 0) return;
    const match = allTasks.find((task) => task._uuid === initialTaskId);
    if (match) {
      setPanelTask(match);
    }
  }, [initialTaskId, loading, allTasks]);

  const refreshWaitingTaskIds = useCallback(async () => {
    if (!selectedProjectId || !isInternalMode) return;
    const taskIds = projectTasks.map((task) => task._uuid);
    setWaitingTaskIds(await fetchWaitingForResponseTaskIds(taskIds));
  }, [selectedProjectId, isInternalMode, projectTasks]);

  const tableTasks = mainTasks;

  const hasActiveProject = Boolean(selectedProjectId) || legacyClientTaskView;
  const canEditTasks =
    hasActiveProject && !projectsLoading && !loading && !projectReadOnly;
  const showTaskWorkspace =
    hasActiveProject &&
    !projectsLoading &&
    (loading || projectTasks.length > 0 || panelTask !== undefined);
  const useTableViewportLayout =
    showTaskWorkspace && viewMode === "table" && !isFullscreen;
  const tableScrollMaxHeight = useTableScrollMaxHeight(
    tableScrollRef,
    showTaskWorkspace && viewMode === "table" && !isFullscreen && !useTableViewportLayout,
    focusMode
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) return;

      if (event.key === "?" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        setShortcutsModalOpen((prev) => !prev);
        return;
      }

      if (event.key === "f" || event.key === "F") {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        event.preventDefault();
        toggleFocusMode();
        return;
      }

      if (event.key === "Escape") {
        if (focusMode) {
          event.preventDefault();
          setFocusMode(false);
        }
        if (isFullscreen) {
          void exitFullscreen();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    focusMode,
    isFullscreen,
    toggleFocusMode,
    setFocusMode,
    exitFullscreen,
  ]);

  const columnFilterContext = useMemo(
    () => ({
      columns: tableColumns,
      subtaskSearchText: (task: Task) =>
        subtaskProgressLabel(
          getSubtaskProgressForTask(task._uuid, projectTasks)
        ),
    }),
    [tableColumns, projectTasks]
  );

  const filteredMainTasks = useMemo(
    () => filterAndSortTasks(tableTasks, filters, columnFilterContext),
    [tableTasks, filters, columnFilterContext]
  );

  const recentMainTasks = useMemo(
    () => filteredMainTasks.filter(isRecentTask),
    [filteredMainTasks]
  );

  const clientActivityMainTasks = useMemo(
    () => filteredMainTasks.filter(isClientActivityTask),
    [filteredMainTasks]
  );

  const attentionMainTasks = useMemo(
    () =>
      filteredMainTasks.filter((task) =>
        taskNeedsAttention(task, waitingTaskIds)
      ),
    [filteredMainTasks, waitingTaskIds]
  );

  const myMainTasks = useMemo(
    () => filterTasksForUser(filteredMainTasks, userHandle),
    [filteredMainTasks, userHandle]
  );

  const waitingMainTasks = useMemo(
    () =>
      filteredMainTasks.filter(
        (task) => waitingTaskIds.has(task._uuid) && !isTaskComplete(task)
      ),
    [filteredMainTasks, waitingTaskIds]
  );

  const unacknowledgedMainTasks = useMemo(
    () => filteredMainTasks.filter(isUnacknowledgedClientTask),
    [filteredMainTasks]
  );

  const clientUnacknowledgedCount = useMemo(
    () => tableTasks.filter(isUnacknowledgedClientTask).length,
    [tableTasks]
  );

  const clientMyTasksCount = useMemo(
    () => filterTasksForUser(tableTasks, userHandle).filter((t) => !isTaskComplete(t)).length,
    [tableTasks, userHandle]
  );

  const filteredMainTasksForView = useMemo(() => {
    if (showRecentOnly) return recentMainTasks;
    if (clientActivityOnly) return clientActivityMainTasks;
    if (attentionOnly) return attentionMainTasks;
    if (waitingOnly) return waitingMainTasks;
    if (myTasksOnly) return myMainTasks;
    if (unacknowledgedOnly) return unacknowledgedMainTasks;
    return filteredMainTasks;
  }, [
    showRecentOnly,
    clientActivityOnly,
    attentionOnly,
    waitingOnly,
    myTasksOnly,
    unacknowledgedOnly,
    recentMainTasks,
    clientActivityMainTasks,
    attentionMainTasks,
    waitingMainTasks,
    myMainTasks,
    unacknowledgedMainTasks,
    filteredMainTasks,
  ]);

  const visibleTasks = useMemo(
    () =>
      flattenVisibleHierarchy(
        filteredMainTasksForView,
        projectTasks,
        expandedParentIds,
        filters.sort === "execution" ? compareExecutionOrder : undefined
      ),
    [filteredMainTasksForView, expandedParentIds, projectTasks, filters.sort]
  );

  const tableDisplayRows = useMemo(
    () =>
      buildTableDisplayRows(
        visibleTasks,
        groupByArea,
        collapsedAreaGroups,
        filters.sort
      ),
    [visibleTasks, groupByArea, collapsedAreaGroups, filters.sort]
  );

  const toggleGroupByArea = useCallback(() => {
    setGroupByArea((prev) => {
      const next = !prev;
      persistGroupByArea(next);
      if (!next) {
        setCollapsedAreaGroups(new Set());
      }
      return next;
    });
  }, []);

  const toggleAreaGroupCollapsed = useCallback((groupKey: string) => {
    setCollapsedAreaGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  }, []);

  const handleAreaSortAscending = useCallback(() => {
    setFilters((prev) => ({ ...prev, sort: "area-asc" }));
  }, []);

  const handleAreaSortDescending = useCallback(() => {
    setFilters((prev) => ({ ...prev, sort: "area-desc" }));
  }, []);

  const columnWidthStorage = useMemo(
    () => columnWidthStorageKey(mode, showOptionalColumns, showClientColumns),
    [mode, showOptionalColumns, showClientColumns]
  );

  const {
    getWidth: getColumnWidth,
    tableMinWidth,
    startColumnResize,
    fitColumnToContent,
  } = useTaskTableColumnWidths({
    columns: tableColumns,
    tasks: visibleTasks,
    containerRef: tableScrollRef,
    storageKey: columnWidthStorage,
  });

  const toggleParentExpanded = useCallback((parentUuid: string) => {
    setExpandedParentIds((prev) => {
      const next = new Set(prev);
      if (next.has(parentUuid)) next.delete(parentUuid);
      else next.add(parentUuid);
      return next;
    });
  }, []);

  const areaFilterLabel = useMemo(
    () => areaFilterSummaryLabel(filters.area, areas),
    [filters.area, areas]
  );

  const filterSummary = useMemo(
    () =>
      buildFilterSummary(
        filters,
        visibleTasks.length,
        tableTasks.length,
        mode
      ),
    [filters, visibleTasks.length, tableTasks.length, mode]
  );

  const [printDate, setPrintDate] = useState("");

  useEffect(() => {
    setPrintDate(
      new Date().toLocaleString("en-GB", {
        dateStyle: "medium",
        timeStyle: "short",
      })
    );
  }, []);

  const colSpan = tableColumns.length;
  const tableColSpan = colSpan + 1;

  const allVisibleSelected =
    visibleTasks.length > 0 &&
    visibleTasks.every((task) => selectedIds.has(task._uuid));
  const someVisibleSelected = visibleTasks.some((task) =>
    selectedIds.has(task._uuid)
  );

  const bulkStatusOptions = isInternalMode
    ? SB_STATUS_OPTIONS
    : CLIENT_STATUS_OPTIONS;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate =
        someVisibleSelected && !allVisibleSelected;
    }
  }, [someVisibleSelected, allVisibleSelected]);

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAllVisible = useCallback(() => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const task of visibleTasks) next.delete(task._uuid);
      } else {
        for (const task of visibleTasks) next.add(task._uuid);
      }
      return next;
    });
  }, [allVisibleSelected, visibleTasks]);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    setBulkStatusValue("");
    setBulkPriorityValue("");
  }, []);

  const bulkHierarchyCandidates = useMemo(() => {
    return [...selectedIds]
      .map((id) => projectTasks.find((task) => task._uuid === id))
      .filter((task): task is Task => Boolean(task))
      .filter(
        (task) =>
          canMoveTaskToSubtask(task, projectTasks) ||
          canReparentSubtask(task, projectTasks)
      );
  }, [projectTasks, selectedIds]);

  function openPanel(task: Task) {
    if (!hasActiveProject) return;
    setPanelTask(task);
    if (!isInternalMode && selectedProjectId) {
      void notifyProjectFeedEvent({
        projectId: selectedProjectId,
        task,
        eventType: "client_task_opened",
        summary: `Client opened task #${task.id} ${(task.Issue ?? "").trim() || "Untitled"}`,
        clientVisible: true,
        users,
      });
    }
  }

  function openNewPanel() {
    if (!selectedProjectId) {
      setProjectActionError(
        "Select or create a project before adding tasks."
      );
      return;
    }
    setPanelTask(null);
  }

  function closePanel() {
    setPanelTask(undefined);
  }

  const {
    handleCellClick,
    handleCellDoubleClick,
    isCellSelected,
    isCellEditing,
    startEditing: startCellEditing,
    stopEditing: stopCellEditing,
    handleCommitNavigate,
  } = useTableCellNavigation({
    tasks: visibleTasks,
    columns: tableColumns,
    enabled: viewMode === "table" && showTaskWorkspace,
    canEditTasks,
    containerRef: tableScrollRef,
    onOpenTask: openPanel,
  });

  const cellEditControlProps = useCallback(
    (taskUuid: string, columnId: string) => ({
      isEditing: isCellEditing(taskUuid, columnId),
      onEditingChange: (editing: boolean) => {
        if (editing) {
          startCellEditing({ taskUuid, columnId });
        } else {
          stopCellEditing();
        }
      },
      deferActivation: true,
      onCommitNavigate: handleCommitNavigate,
    }),
    [
      handleCommitNavigate,
      isCellEditing,
      startCellEditing,
      stopCellEditing,
    ]
  );

  const rememberDueDateBaseline = useCallback(
    (parentId: string, previousDue: string) => {
      if (dueShiftBaselineRef.current[parentId] == null) {
        dueShiftBaselineRef.current[parentId] = previousDue;
      }
    },
    []
  );

  const commitScheduleTasks = useCallback((updates: Map<string, Task>) => {
    if (updates.size === 0) return;
    const base = scheduleMirrorRef.current ?? allTasksRef.current;
    const next = base.map((row) => updates.get(row._uuid) ?? row);
    scheduleMirrorRef.current = next;
    allTasksRef.current = next;
    setAllTasks((prev) => prev.map((row) => updates.get(row._uuid) ?? row));
    setPanelTask((prev) => {
      if (prev == null) return prev;
      return updates.get(prev._uuid) ?? prev;
    });
  }, []);

  const enqueueDueDateShift = useCallback(
    (parentId: string, nextDue: string) => {
      dueShiftTargetRef.current[parentId] = nextDue;
      const previous = dueShiftChainRef.current[parentId] ?? Promise.resolve();
      const job = previous.then(() => runDueDateShift(parentId));
      dueShiftChainRef.current[parentId] = job.then(
        () => undefined,
        () => undefined
      );
      return job;

      async function runDueDateShift(taskId: string) {
        const baseline = dueShiftBaselineRef.current[taskId];
        const target = dueShiftTargetRef.current[taskId];
        if (!baseline || !target) {
          if (!baseline) delete dueShiftBaselineRef.current[taskId];
          return;
        }
        if (baseline === target) {
          delete dueShiftBaselineRef.current[taskId];
          return;
        }

        const claimedTarget = target;
        const tasks = scheduleMirrorRef.current ?? allTasksRef.current;
        const subtaskPlanned = planSubtaskDueDateShift(
          tasks,
          taskId,
          baseline,
          claimedTarget
        );
        const depPlanned = planDependentSuccessorsShift(
          tasks,
          projectDependencies,
          taskId,
          baseline,
          claimedTarget
        );
        const seenShiftIds = new Set<string>();
        const planned = [...subtaskPlanned, ...depPlanned].filter((item) => {
          if (seenShiftIds.has(item.task._uuid)) return false;
          seenShiftIds.add(item.task._uuid);
          return true;
        });
        if (planned.length === 0) {
          if (dueShiftTargetRef.current[taskId] === claimedTarget) {
            delete dueShiftBaselineRef.current[taskId];
          }
          return;
        }

        commitScheduleTasks(
          new Map(
            planned.map((item) => [
              item.task._uuid,
              applyScheduleShift(item.task, item.payload),
            ])
          )
        );

        const results = await Promise.allSettled(
          planned.map(async (item) => {
            const updated = await updateTask(mode, item.task._uuid, item.payload);
            return { item, updated };
          })
        );

        const failed = results.flatMap((result, index) =>
          result.status === "rejected" ? [planned[index].task] : []
        );
        if (failed.length > 0) {
          commitScheduleTasks(
            new Map(planned.map((item) => [item.task._uuid, item.task]))
          );
          setProjectActionError(
            "The main due date was saved, but some subtask dates could not be moved. Change the main due date again to retry."
          );
          return;
        }

        const saved = new Map(
          results.flatMap((result) =>
            result.status === "fulfilled"
              ? [[result.value.item.task._uuid, result.value.updated] as const]
              : []
          )
        );
        commitScheduleTasks(saved);

        if (dueShiftTargetRef.current[taskId] === claimedTarget) {
          delete dueShiftBaselineRef.current[taskId];
        } else {
          dueShiftBaselineRef.current[taskId] = claimedTarget;
        }

        if (!isInternalMode || !selectedProjectId) return;
        for (const result of results) {
          if (result.status !== "fulfilled") continue;
          const { item, updated } = result.value;
          const previousDueValue =
            normalizeDateInput(item.task["Date Due"]) || null;
          const nextDueValue = normalizeDateInput(updated["Date Due"]) || null;
          if (previousDueValue !== nextDueValue) {
            void logSingleTaskFieldChange(
              item.task._uuid,
              "Date Due",
              previousDueValue,
              nextDueValue
            );
            void notifyTaskFieldChange({
              previous: item.task,
              updated,
              fieldName: "Date Due",
              projectId: selectedProjectId,
              users,
            });
          }
          const previousStart =
            normalizeDateInput(
              item.task["Intervention Date"] ?? item.task.intervention_date
            ) || null;
          const nextStart =
            normalizeDateInput(
              updated["Intervention Date"] ?? updated.intervention_date
            ) || null;
          if (previousStart !== nextStart) {
            void logSingleTaskFieldChange(
              item.task._uuid,
              "Intervention Date",
              previousStart,
              nextStart
            );
          }
        }
      }
    },
    [
      commitScheduleTasks,
      isInternalMode,
      mode,
      selectedProjectId,
      setProjectActionError,
      users,
    ]
  );

  const clearDueDateShift = useCallback((parentId: string) => {
    delete dueShiftBaselineRef.current[parentId];
    delete dueShiftTargetRef.current[parentId];
  }, []);

  const handlePanelUpdated = useCallback(
    (updated: Task) => {
      const previous = (scheduleMirrorRef.current ?? allTasksRef.current).find(
        (task) => task._uuid === updated._uuid
      );
      const previousDue = normalizeDateInput(previous?.["Date Due"]) ?? "";
      const nextDue = normalizeDateInput(updated["Date Due"]) ?? "";

      setAllTasks((prev) =>
        prev.map((task) => (task._uuid === updated._uuid ? updated : task))
      );
      setPanelTask(updated);
      allTasksRef.current = allTasksRef.current.map((task) =>
        task._uuid === updated._uuid ? updated : task
      );
      if (scheduleMirrorRef.current) {
        scheduleMirrorRef.current = scheduleMirrorRef.current.map((task) =>
          task._uuid === updated._uuid ? updated : task
        );
      }

      if (previousDue === nextDue) return;
      rememberDueDateBaseline(updated._uuid, previousDue);
      void enqueueDueDateShift(updated._uuid, nextDue);
    },
    [enqueueDueDateShift, rememberDueDateBaseline]
  );

  const handlePanelCreated = useCallback((created: Task) => {
    setAllTasks((prev) =>
      [...prev, created].sort((a, b) => a.id - b.id)
    );
    setPanelTask(created);
  }, []);

  const scheduleTasksDeleteUndo = useCallback(
    (tasksToDelete: Task[]) => {
      if (tasksToDelete.length === 0) return;
      const snapshots = tasksToDelete.map((task) => ({ ...task }));
      const deletedIds = new Set(snapshots.map((task) => task._uuid));

      setAllTasks((prev) => prev.filter((task) => !deletedIds.has(task._uuid)));
      setPanelTask((prev) =>
        prev != null && deletedIds.has(prev._uuid) ? undefined : prev
      );

      const restoreSnapshots = () => {
        setAllTasks((prev) => {
          const existing = new Set(prev.map((task) => task._uuid));
          const restored = snapshots.filter((task) => !existing.has(task._uuid));
          return [...prev, ...restored].sort((a, b) => a.id - b.id);
        });
      };

      pushUndo({
        title: deleteUndoTitle(snapshots.length),
        message: deleteUndoMessage(snapshots),
        onUndo: restoreSnapshots,
        onCommit: async () => {
          try {
            await deleteTasksApi(
              mode,
              snapshots.map((task) => task._uuid)
            );
          } catch (err) {
            restoreSnapshots();
            setBulkActionError(
              err instanceof Error
                ? err.message
                : "Failed to delete tasks. They were restored."
            );
          }
        },
      });
    },
    [mode, pushUndo]
  );

  const handlePanelDeleted = useCallback(
    (deleted: Task) => {
      scheduleTasksDeleteUndo([deleted]);
    },
    [scheduleTasksDeleteUndo]
  );

  const handlePanelNumberChanged = useCallback(
    async (updated: Task) => {
      setPanelTask(updated);
      await loadTasks();
    },
    [loadTasks]
  );

  const handleGanttScheduleChange = useCallback(
    async (task: Task, startDate: string, endDate: string) => {
      const taskId = task._uuid;
      const previousStart =
        normalizeDateInput(task["Intervention Date"] ?? task.intervention_date) ??
        "";
      const previousDue = normalizeDateInput(task["Date Due"]) ?? "";
      const nextStart = normalizeDateInput(startDate) ?? "";
      const nextDue = normalizeDateInput(endDate) ?? "";
      const dueChanged = previousDue !== nextDue;
      const offerUndo = shouldOfferGanttScheduleUndo(
        previousStart,
        previousDue,
        nextStart,
        nextDue
      );
      const ownedBaseline =
        dueChanged && dueShiftBaselineRef.current[taskId] == null;
      if (ownedBaseline) {
        rememberDueDateBaseline(taskId, previousDue);
      }
      const payload = {
        "Intervention Date": startDate,
        "Date Due": endDate,
      };
      const previousPayload = {
        "Intervention Date": previousStart || startDate,
        "Date Due": previousDue || endDate,
      };
      const optimistic: Task = {
        ...task,
        "Intervention Date": startDate,
        intervention_date: startDate,
        "Date Due": endDate,
      };

      setAllTasks((prev) =>
        prev.map((row) => (row._uuid === taskId ? optimistic : row))
      );
      setPanelTask((prev) =>
        prev != null && prev._uuid === taskId ? optimistic : prev
      );

      try {
        const updated = await updateTask(mode, taskId, payload);
        setAllTasks((prev) =>
          prev.map((row) => (row._uuid === updated._uuid ? updated : row))
        );
        setPanelTask((prev) =>
          prev != null && prev._uuid === updated._uuid ? updated : prev
        );
        if (dueChanged) {
          await enqueueDueDateShift(
            taskId,
            normalizeDateInput(updated["Date Due"]) ?? nextDue
          );
        }
        if (offerUndo) {
          pushUndo({
            title: ganttScheduleUndoTitle(),
            message: ganttScheduleUndoMessage(task),
            onUndo: async () => {
              const restored = await updateTask(mode, taskId, previousPayload);
              setAllTasks((prev) =>
                prev.map((row) =>
                  row._uuid === restored._uuid ? restored : row
                )
              );
              setPanelTask((prev) =>
                prev != null && prev._uuid === restored._uuid ? restored : prev
              );
              if (dueChanged) {
                rememberDueDateBaseline(
                  taskId,
                  normalizeDateInput(updated["Date Due"]) ?? nextDue
                );
                await enqueueDueDateShift(
                  taskId,
                  normalizeDateInput(restored["Date Due"]) ?? previousDue
                );
              }
            },
          });
        }
      } catch (err) {
        setAllTasks((prev) =>
          prev.map((row) => (row._uuid === taskId ? task : row))
        );
        setPanelTask((prev) =>
          prev != null && prev._uuid === taskId ? task : prev
        );
        if (ownedBaseline && dueShiftTargetRef.current[taskId] == null) {
          clearDueDateShift(taskId);
        }
        throw err;
      }
    },
    [
      clearDueDateShift,
      enqueueDueDateShift,
      mode,
      pushUndo,
      rememberDueDateBaseline,
    ]
  );

  const handleBoardMove = useCallback(
    async (task: Task, groupBy: BoardGroupBy, bucketId: string) => {
      let payload = boardMovePayload(groupBy, bucketId) as TaskPayload;
      if (Object.keys(payload).length === 0) return;
      if (typeof payload["SB Status"] === "string") {
        payload = reopenFieldsForSbStatus(task, payload["SB Status"]);
      }

      if (
        (payload.status && isStartedOrCompletedStatus(payload.status)) ||
        (typeof payload["SB Status"] === "string" &&
          sbStatusChangeRequiresPredecessorCheck(task, payload["SB Status"])) ||
        Boolean(payload["Date Completed"]?.trim())
      ) {
        const check = canStartTaskWithDependencies(
          task,
          projectTasks,
          projectDependencies
        );
        if (!check.allowed) {
          setTaskActionError(
            check.reason ??
              "Cannot start or complete this task until its predecessor tasks are completed."
          );
          return;
        }
      }

      const previousPayload: TaskPayload = {};
      for (const key of Object.keys(payload) as (keyof TaskPayload)[]) {
        const prior = task[key as keyof Task];
        (previousPayload as Record<string, unknown>)[key as string] =
          prior == null ? "" : prior;
      }

      const optimistic: Task = { ...task, ...payload };
      setAllTasks((prev) =>
        prev.map((row) => (row._uuid === task._uuid ? optimistic : row))
      );

      try {
        const updated = await updateTask(mode, task._uuid, payload);
        setAllTasks((prev) =>
          prev.map((row) => (row._uuid === updated._uuid ? updated : row))
        );
        setPanelTask((prev) =>
          prev != null && prev._uuid === updated._uuid ? updated : prev
        );
        const title = (task.Issue ?? "").trim() || "Untitled task";
        pushUndo({
          title: "Task moved",
          message: `${task.id} · ${title}`,
          onUndo: async () => {
            const restored = await updateTask(
              mode,
              task._uuid,
              previousPayload
            );
            setAllTasks((prev) =>
              prev.map((row) =>
                row._uuid === restored._uuid ? restored : row
              )
            );
            setPanelTask((prev) =>
              prev != null && prev._uuid === restored._uuid ? restored : prev
            );
          },
        });
      } catch (err) {
        setAllTasks((prev) =>
          prev.map((row) => (row._uuid === task._uuid ? task : row))
        );
        throw err;
      }
    },
    [mode, projectDependencies, projectTasks, pushUndo]
  );

  const handleCreateBoardBucket = useCallback(
    async (name: string) => {
      if (!selectedProjectId) {
        throw new Error("Select a project before adding buckets.");
      }
      const created = await createProjectBucket(selectedProjectId, name);
      setProjectBuckets((prev) => [...prev, created]);
    },
    [selectedProjectId]
  );

  const handleToggleTaskLabel = useCallback(
    async (task: Task, labelId: string) => {
      const current = Array.isArray(task.board_label_ids)
        ? task.board_label_ids
        : [];
      const next = current.includes(labelId)
        ? current.filter((id) => id !== labelId)
        : [...current, labelId];
      const payload: TaskPayload = { board_label_ids: next };
      const optimistic: Task = { ...task, board_label_ids: next };
      setAllTasks((prev) =>
        prev.map((row) => (row._uuid === task._uuid ? optimistic : row))
      );
      setPanelTask((prev) =>
        prev != null && prev._uuid === task._uuid ? optimistic : prev
      );
      try {
        const updated = await updateTask(mode, task._uuid, payload);
        setAllTasks((prev) =>
          prev.map((row) => (row._uuid === updated._uuid ? updated : row))
        );
        setPanelTask((prev) =>
          prev != null && prev._uuid === updated._uuid ? updated : prev
        );
      } catch (err) {
        setAllTasks((prev) =>
          prev.map((row) => (row._uuid === task._uuid ? task : row))
        );
        setPanelTask((prev) =>
          prev != null && prev._uuid === task._uuid ? task : prev
        );
        throw err;
      }
    },
    [mode]
  );

  const handleBoardQuickAdd = useCallback(
    async (title: string, bucketId: string, groupBy: BoardGroupBy) => {
      if (!selectedProjectId) {
        throw new Error("Select a project before adding tasks.");
      }
      const bucketFields = boardMovePayload(groupBy, bucketId);
      const created = await createTask(mode, {
        Issue: title,
        project_id: selectedProjectId,
        ...bucketFields,
      } as TaskPayload);
      setAllTasks((prev) => [...prev, created].sort((a, b) => a.id - b.id));
      setPanelTask(created);
    },
    [mode, selectedProjectId]
  );

  const handleTableQuickAdd = useCallback(
    async (title: string) => {
      if (!selectedProjectId) {
        throw new Error("Select a project before adding tasks.");
      }
      const created = await createTask(mode, {
        Issue: title,
        project_id: selectedProjectId,
      } as TaskPayload);
      setAllTasks((prev) => [...prev, created].sort((a, b) => a.id - b.id));
    },
    [mode, selectedProjectId]
  );

  const confirmBulkDelete = useCallback(() => {
    if (selectedIds.size === 0) return;
    setBulkActionError(null);
    const selected = allTasksRef.current.filter((task) =>
      selectedIds.has(task._uuid)
    );
    clearSelection();
    setBulkDeleteConfirmOpen(false);
    scheduleTasksDeleteUndo(selected);
  }, [selectedIds, clearSelection, scheduleTasksDeleteUndo]);

  const confirmRenumberProject = useCallback(async () => {
    if (!selectedProjectId) return;
    setBulkApplying(true);
    setBulkActionError(null);
    try {
      await renumberProjectTasksApi(selectedProjectId);
      await loadTasks();
      clearSelection();
      setRenumberConfirmOpen(false);
    } catch (err) {
      setBulkActionError(
        err instanceof Error ? err.message : "Failed to renumber tasks."
      );
    } finally {
      setBulkApplying(false);
    }
  }, [selectedProjectId, loadTasks, clearSelection]);

  const handleInlineFieldUpdate = useCallback(
    async (
      task: Task,
      fieldName: keyof Task,
      value: string,
      options?: { recordUndo?: boolean }
    ) => {
      if (!selectedProjectId && !legacyClientTaskView) {
        setProjectActionError("Select a project before editing tasks.");
        return;
      }

      if (
        (fieldName === "status" && isStartedOrCompletedStatus(value)) ||
        (fieldName === "SB Status" &&
          sbStatusChangeRequiresPredecessorCheck(task, value)) ||
        (fieldName === "Date Completed" && Boolean(value.trim()))
      ) {
        const check = canStartTaskWithDependencies(
          task,
          projectTasks,
          projectDependencies
        );
        if (!check.allowed) {
          setTaskActionError(
            check.reason ??
              "Cannot start or complete this task until its predecessor tasks are completed."
          );
          return;
        }
      }

      const taskId = task._uuid;
      const isDueDate = String(fieldName) === "Date Due";
      const previousDue = normalizeDateInput(task["Date Due"]) ?? "";
      const ownedBaseline =
        isDueDate && dueShiftBaselineRef.current[taskId] == null;
      if (ownedBaseline) {
        rememberDueDateBaseline(taskId, previousDue);
      }
      const saveKey = inlineSaveKey(taskId, String(fieldName));
      const version = (updateVersionRef.current[taskId] ?? 0) + 1;
      updateVersionRef.current[taskId] = version;
      const currentVersion = version;

      const payload =
        fieldName === "SB Status"
          ? reopenFieldsForSbStatus(task, value)
          : ({ [fieldName]: value } as TaskPayload);
      const previousTask = task;
      const optimisticTask: Task = { ...task, ...payload };

      setAllTasks((prev) =>
        prev.map((row) => (row._uuid === taskId ? optimisticTask : row))
      );
      setPanelTask((prev) =>
        prev != null && prev._uuid === taskId ? optimisticTask : prev
      );

      setSavingMap((prev) => ({ ...prev, [saveKey]: "saving" }));

      try {
        const updated = await updateTask(mode, taskId, payload);

        if (updateVersionRef.current[taskId] !== currentVersion) {
          if (isDueDate) {
            void enqueueDueDateShift(
              taskId,
              normalizeDateInput(updated["Date Due"]) ?? value
            );
          }
          return;
        }

        setAllTasks((prev) =>
          prev.map((row) => (row._uuid === updated._uuid ? updated : row))
        );
        setPanelTask((prev) =>
          prev != null && prev._uuid === updated._uuid ? updated : prev
        );
        setSavingMap((prev) => ({ ...prev, [saveKey]: "saved" }));
        scheduleInlineSaveStatusClear(saveKey);

        if (options?.recordUndo !== false) {
          const prevRaw = previousTask[fieldName];
          const previousValue = isDueDate
            ? previousDue
            : prevRaw == null
              ? ""
              : String(prevRaw);
          inlineUndoRef.current = pushInlineUndo(inlineUndoRef.current, {
            taskUuid: taskId,
            fieldName,
            previousValue,
            nextValue: value,
          });
        }

        if (isInternalMode) {
          try {
            const previousValue = previousTask[fieldName];
            const oldValue =
              previousValue == null || String(previousValue).trim() === ""
                ? null
                : String(previousValue).trim();
            const newValue = value.trim() === "" ? null : value.trim();
            await logSingleTaskFieldChange(
              taskId,
              String(fieldName),
              oldValue,
              newValue
            );
          } catch {
            // Activity logging must not block inline saves.
          }

          if (selectedProjectId) {
            void notifyTaskFieldChange({
              previous: previousTask,
              updated,
              fieldName,
              projectId: selectedProjectId,
              users,
            });
          }
        }

        if (isDueDate) {
          await enqueueDueDateShift(
            taskId,
            normalizeDateInput(updated["Date Due"]) ?? value
          );
        }
      } catch (err) {
        if (updateVersionRef.current[taskId] !== currentVersion) {
          return;
        }
        if (ownedBaseline && dueShiftTargetRef.current[taskId] == null) {
          clearDueDateShift(taskId);
        }
        setAllTasks((prev) =>
          prev.map((row) =>
            row._uuid === previousTask._uuid ? previousTask : row
          )
        );
        setPanelTask((prev) =>
          prev != null && prev._uuid === previousTask._uuid
            ? previousTask
            : prev
        );
        setSavingMap((prev) => ({ ...prev, [saveKey]: "error" }));
        scheduleInlineSaveStatusClear(saveKey);
        console.warn(
          "Failed to save inline edit:",
          err instanceof Error ? err.message : err
        );
        throw err;
      }
    },
    [clearDueDateShift, enqueueDueDateShift, isInternalMode, mode, rememberDueDateBaseline, scheduleInlineSaveStatusClear, selectedProjectId, legacyClientTaskView, setProjectActionError, users]
  );

  const applyBulkField = useCallback(
    async (fieldName: keyof Task, value: string) => {
      if (selectedIds.size === 0 || !value) return;

      const taskIds = Array.from(selectedIds);
      const tasksToUpdate = taskIds
        .map((id) => allTasks.find((task) => task._uuid === id))
        .filter((task): task is Task => task != null);

      if (tasksToUpdate.length === 0) return;

      const total = taskIds.length;
      const fieldKey = String(fieldName);
      const payloadFor = (task: Task): TaskPayload =>
        fieldKey === "SB Status"
          ? reopenFieldsForSbStatus(task, value)
          : ({ [fieldName]: value } as TaskPayload);
      const firstPayload = payloadFor(tasksToUpdate[0]);
      const uniformPayload = tasksToUpdate.every(
        (task) =>
          JSON.stringify(payloadFor(task)) === JSON.stringify(firstPayload)
      );

      if (!uniformPayload) {
        setBulkApplying(true);
        setBulkProgressTotal(total);
        setBulkProgressCompleted(0);
        try {
          const results = await Promise.allSettled(
            tasksToUpdate.map((task) =>
              handleInlineFieldUpdate(task, fieldName, value)
            )
          );
          if (results.some((result) => result.status === "rejected")) {
            setBulkActionError("Some selected tasks could not be updated.");
          } else {
            clearSelection();
          }
        } finally {
          setBulkApplying(false);
          setBulkProgressCompleted(0);
          setBulkProgressTotal(0);
        }
        return;
      }

      setBulkProgressTotal(total);
      setBulkProgressCompleted(0);

      const payload = firstPayload;
      const bulkVersions = new Map<string, number>();
      const previousTasks = new Map(
        tasksToUpdate.map((task) => [task._uuid, task] as const)
      );

      setBulkApplying(true);

      for (const task of tasksToUpdate) {
        const taskId = task._uuid;
        const version = (updateVersionRef.current[taskId] ?? 0) + 1;
        updateVersionRef.current[taskId] = version;
        bulkVersions.set(taskId, version);

        const saveKey = inlineSaveKey(taskId, fieldKey);
        setSavingMap((prev) => ({ ...prev, [saveKey]: "saving" }));
      }

      setAllTasks((prev) =>
        prev.map((row) =>
          bulkVersions.has(row._uuid) ? { ...row, ...payload } : row
        )
      );
      setPanelTask((prev) => {
        if (prev == null || !bulkVersions.has(prev._uuid)) return prev;
        return { ...prev, ...payload };
      });

      const mergeChunkResults = (updated: Task[], chunkIds: string[]) => {
        const updatedById = new Map(updated.map((task) => [task._uuid, task]));

        setBulkProgressCompleted((prev) => prev + chunkIds.length);

        setAllTasks((prev) =>
          prev.map((row) => {
            const version = bulkVersions.get(row._uuid);
            if (version == null) return row;
            if (updateVersionRef.current[row._uuid] !== version) return row;
            return updatedById.get(row._uuid) ?? row;
          })
        );
        setPanelTask((prev) => {
          if (prev == null || !bulkVersions.has(prev._uuid)) return prev;
          const version = bulkVersions.get(prev._uuid);
          if (
            version == null ||
            updateVersionRef.current[prev._uuid] !== version
          ) {
            return prev;
          }
          return updatedById.get(prev._uuid) ?? prev;
        });

        for (const task of updated) {
          const taskId = task._uuid;
          const version = bulkVersions.get(taskId);
          if (version == null || updateVersionRef.current[taskId] !== version) {
            continue;
          }
          const saveKey = inlineSaveKey(taskId, fieldKey);
          setSavingMap((prev) => ({ ...prev, [saveKey]: "saved" }));
          scheduleInlineSaveStatusClear(saveKey);
        }
      };

      const revertBulkOptimistic = (onlyTaskIds?: Set<string>) => {
        setAllTasks((prev) =>
          prev.map((row) => {
            if (onlyTaskIds && !onlyTaskIds.has(row._uuid)) return row;
            const version = bulkVersions.get(row._uuid);
            if (version == null) return row;
            if (updateVersionRef.current[row._uuid] !== version) return row;
            return previousTasks.get(row._uuid) ?? row;
          })
        );
        setPanelTask((prev) => {
          if (prev == null || !bulkVersions.has(prev._uuid)) return prev;
          if (onlyTaskIds && !onlyTaskIds.has(prev._uuid)) return prev;
          const version = bulkVersions.get(prev._uuid);
          if (version == null || updateVersionRef.current[prev._uuid] !== version) {
            return prev;
          }
          return previousTasks.get(prev._uuid) ?? prev;
        });
        for (const [taskId, version] of bulkVersions) {
          if (onlyTaskIds && !onlyTaskIds.has(taskId)) continue;
          if (updateVersionRef.current[taskId] !== version) continue;
          const saveKey = inlineSaveKey(taskId, fieldKey);
          setSavingMap((prev) => ({ ...prev, [saveKey]: "error" }));
          scheduleInlineSaveStatusClear(saveKey);
        }
      };

      try {
        const chunks = chunkArray(taskIds, BULK_UPDATE_CHUNK_SIZE);
        const chunkOutcomes = await Promise.all(
          chunks.map(async (chunkIds) => {
            try {
              const results = await updateTasksBulk(mode, chunkIds, payload);
              mergeChunkResults(results, chunkIds);
              return { ok: true as const, chunkIds };
            } catch (err) {
              return {
                ok: false as const,
                chunkIds,
                err,
              };
            }
          })
        );

        const failedChunks = chunkOutcomes.filter((outcome) => !outcome.ok);
        if (failedChunks.length === 0) {
          clearSelection();
          return;
        }

        console.warn(
          "Bulk update failed for one or more chunks, falling back to per-task updates:",
          failedChunks.map((chunk) =>
            chunk.err instanceof Error ? chunk.err.message : chunk.err
          )
        );

        const failedIds = new Set(
          failedChunks.flatMap((chunk) => chunk.chunkIds)
        );
        const tasksForFallback = tasksToUpdate.filter((task) =>
          failedIds.has(task._uuid)
        );

        for (const task of tasksForFallback) {
          const taskId = task._uuid;
          const version = bulkVersions.get(taskId);
          if (version != null && updateVersionRef.current[taskId] === version) {
            updateVersionRef.current[taskId] = version - 1;
          }
        }

        const results = await Promise.allSettled(
          tasksForFallback.map((task) =>
            handleInlineFieldUpdate(task, fieldName, value)
          )
        );

        if (
          tasksForFallback.length > 0 &&
          results.every((result) => result.status === "rejected")
        ) {
          revertBulkOptimistic(failedIds);
        }

        clearSelection();
      } catch (bulkErr) {
        console.warn(
          "Bulk update failed, falling back to per-task updates:",
          bulkErr instanceof Error ? bulkErr.message : bulkErr
        );

        for (const [taskId, version] of bulkVersions) {
          if (updateVersionRef.current[taskId] === version) {
            updateVersionRef.current[taskId] = version - 1;
          }
        }

        const results = await Promise.allSettled(
          tasksToUpdate.map((task) =>
            handleInlineFieldUpdate(task, fieldName, value)
          )
        );

        if (results.every((result) => result.status === "rejected")) {
          revertBulkOptimistic();
        }

        clearSelection();
      } finally {
        setBulkApplying(false);
        setBulkProgressCompleted(0);
        setBulkProgressTotal(0);
      }
    },
    [
      selectedIds,
      allTasks,
      mode,
      handleInlineFieldUpdate,
      clearSelection,
      scheduleInlineSaveStatusClear,
    ]
  );

  function inlineCellStatus(taskId: string, field: string): SyncStatus | undefined {
    return savingMap[inlineSaveKey(taskId, field)];
  }

  function renderDueDateDisplay(
    task: Task,
    editable: boolean,
    editProps?: ReturnType<typeof cellEditControlProps>
  ) {
    const dueValue = normalizeDateInput(task["Date Due"]) ?? "";
    const dueStatus = getTaskDueStatus(task);
    const prefix = dueStatusIcon(dueStatus);
    const statusClass = dueStatusClassName(dueStatus);

    if (editable) {
      return (
        <InlineEditableDate
          value={dueValue}
          onSave={(value) =>
            handleInlineFieldUpdate(task, "Date Due", value)
          }
          status={inlineCellStatus(task._uuid, "Date Due")}
          className={statusClass}
          prefix={prefix}
          {...editProps}
        />
      );
    }

    const shown = dueValue || "—";
    return (
      <span className={statusClass}>
        {prefix}
        {shown}
      </span>
    );
  }

  function renderIssueDisplay(
    task: Task,
    editable: boolean,
    editProps?: ReturnType<typeof cellEditControlProps>
  ) {
    const depth = taskDepth(task, projectTasks);
    const isMain = depth === 0;
    const progress = getSubtaskProgressForTask(task._uuid, projectTasks);
    const hasSubtasks = Boolean(progress);
    const expanded = expandedParentIds.has(task._uuid);
    const title = (task.Issue ?? "").trim() || "—";
    const treePrefix = subtaskTreeMarker(task, visibleTasks);

    return (
      <div
        className={`flex items-start gap-1 ${subtaskIndentClass(depth)}`}
        style={subtaskIndentStyle(depth)}
      >
        {hasSubtasks ? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              toggleParentExpanded(task._uuid);
            }}
            className="shrink-0 pt-px text-xs font-semibold text-muted hover:text-primary"
            aria-expanded={expanded}
            aria-label={expanded ? "Collapse subtasks" : "Expand subtasks"}
          >
            {expanded ? "▼" : "▶"}
          </button>
        ) : !isMain ? (
          <span
            className="shrink-0 w-5 pt-px font-mono text-[11px] leading-tight text-muted/80"
            aria-hidden
          >
            {treePrefix}
          </span>
        ) : (
          <span className="w-5 shrink-0" aria-hidden />
        )}
        <div className="min-w-0 flex-1">
          {editable ? (
            <InlineEditableText
              value={task.Issue ?? ""}
              onSave={(value) => handleInlineFieldUpdate(task, "Issue", value)}
              status={inlineCellStatus(task._uuid, "Issue")}
              className={isMain ? mainTaskTitleClass() : subtaskTitleClass()}
              clampLines={2}
              {...editProps}
            />
          ) : (
            <ClampedTableText
              text={title === "—" ? "" : title}
              maxLines={2}
              className={isMain ? mainTaskTitleClass() : subtaskTitleClass()}
            />
          )}
        </div>
        {isInternalMode && waitingTaskIds.has(task._uuid) ? (
          <span
            className="ml-2 inline-flex shrink-0 items-center rounded-full border border-violet-200 bg-violet-100 px-2 py-0.5 text-[10px] font-semibold text-violet-900"
            title="Waiting for internal response to latest client comment"
          >
            💬 Waiting
          </span>
        ) : null}
        {getEffectiveBlockingPredecessors(
          task,
          projectTasks,
          projectDependencies
        ).length > 0 ? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              const first = getEffectiveBlockingPredecessors(
                task,
                projectTasks,
                projectDependencies
              )[0];
              if (first) openPanel(first.predecessor);
            }}
            className="ml-1.5 inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900 hover:bg-amber-100"
            title="Cannot start until predecessor is completed — click to open"
          >
            <span aria-hidden>🔒</span>
            <span>
              {formatBlockedBySummary(
                getEffectiveBlockingPredecessors(
                  task,
                  projectTasks,
                  projectDependencies
                ),
                projectTasks
              )}
            </span>
          </button>
        ) : null}
        {task.is_milestone ? (
          <span className={milestoneBadgeClass()} title="Milestone">
            Milestone
          </span>
        ) : null}
      </div>
    );
  }

  function renderInlineCell(task: Task, colId: string) {
    if (!canEditTasks) return null;

    const taskId = task._uuid;
    const editProps = cellEditControlProps(taskId, colId);
    switch (colId) {
      case "issue":
        return renderIssueDisplay(task, true, editProps);
      case "sb_status":
        return (
          <InlineEditableSelect
            value={(task["SB Status"] ?? "").trim()}
            options={SB_STATUS_OPTIONS}
            onSave={(value) =>
              handleInlineFieldUpdate(task, "SB Status", value)
            }
            status={inlineCellStatus(taskId, "SB Status")}
            {...editProps}
          />
        );
      case "priority": {
        const priority = (task.Priority ?? "").trim();
        return (
          <InlineEditableSelect
            value={priority}
            options={PRIORITY_FILTER_OPTIONS}
            onSave={(value) =>
              handleInlineFieldUpdate(task, "Priority", value)
            }
            status={inlineCellStatus(taskId, "Priority")}
            display={
              priority ? (
                <span className={priorityBadgeClass(task.Priority)}>
                  {task.Priority}
                </span>
              ) : (
                <span>—</span>
              )
            }
            {...editProps}
          />
        );
      }
      case "date_due":
        return renderDueDateDisplay(task, true, editProps);
      default:
        return null;
    }
  }

  function renderTableCell(task: Task, col: TableColumnDef) {
    if (col.id === "id") {
      return taskDisplayId(task, projectTasks);
    }

    if (INLINE_EDIT_IDS.has(col.id)) {
      if (canEditTasks) {
        const content = renderInlineCell(task, col.id);
        if (col.wrapContent) {
          return (
            <div className={`${ui.tableCellWrap} ${col.innerClass ?? ""}`}>
              {content}
            </div>
          );
        }
        return content;
      }

      if (col.id === "date_due") {
        return renderDueDateDisplay(task, false);
      }
      if (col.id === "priority") {
        const priority = (task.Priority ?? "").trim();
        return priority ? (
          <span className={priorityBadgeClass(task.Priority)}>{priority}</span>
        ) : (
          "—"
        );
      }
      if (col.id === "issue") {
        const content = renderIssueDisplay(task, false);
        if (col.wrapContent) {
          return (
            <div className={`${ui.tableCellWrap} ${col.innerClass ?? ""}`}>
              {content}
            </div>
          );
        }
        return content;
      }
      if (col.id === "sb_status") {
        return (task["SB Status"] ?? "").trim() || "—";
      }
    }

    if (col.id === "sb_priority") {
      return (task["SB Priority"] ?? "").trim() ? (
        <span className={sbPriorityBadgeClass(task["SB Priority"])}>
          {task["SB Priority"]}
        </span>
      ) : (
        "—"
      );
    }

    if (isInternalMode && col.id === "sb_owner") {
      return (
        <SbOwnerPills
          owners={parseSbOwners(task["SB Owner"])}
          selectedOwners={filters.sbOwners}
          onToggle={toggleOwnerFilter}
          onHoverOwner={handleOwnerHover}
          onHoverEnd={handleOwnerHoverEnd}
        />
      );
    }

    if (isInternalMode && col.id === "visibility") {
      return (
        <span className={visibilityBadgeClass(task.visibility_scope)}>
          {visibilityBadgeLabel(task.visibility_scope)}
        </span>
      );
    }

    if (col.id === "execution_order") {
      const rankLabel =
        task.execution_rank == null ? "—" : String(task.execution_rank);
      if (!sequenceMode || !canEditTasks || isClosedForSequence(task)) {
        return (
          <span className="tabular-nums text-xs text-primary">{rankLabel}</span>
        );
      }
      return (
        <span className="inline-flex items-center justify-center gap-0.5">
          <button
            type="button"
            className="rounded px-1 text-xs text-muted hover:bg-slate-100 hover:text-primary"
            aria-label={`Move ${task.Issue ?? "task"} earlier in the sequence`}
            onClick={(event) => {
              event.stopPropagation();
              void applyExecutionPlan(task._uuid, null, "up");
            }}
          >
            ↑
          </button>
          <span className="w-4 text-center text-xs font-semibold tabular-nums">
            {rankLabel}
          </span>
          <button
            type="button"
            className="rounded px-1 text-xs text-muted hover:bg-slate-100 hover:text-primary"
            aria-label={`Move ${task.Issue ?? "task"} later in the sequence`}
            onClick={(event) => {
              event.stopPropagation();
              void applyExecutionPlan(task._uuid, null, "down");
            }}
          >
            ↓
          </button>
        </span>
      );
    }

    if (col.id === "links") {
      return (
        <TaskLinksCell
          task={task}
          readOnly={!isInternalMode}
          onManageLinks={openLinkModal}
        />
      );
    }

    if (col.id === "subtasks") {
      const progress = getSubtaskProgressForTask(task._uuid, projectTasks);
      const label = subtaskProgressLabel(progress);
      if (!label) return "—";
      const percent = subtaskProgressPercent(progress);
      const colorClass = subtaskProgressColorClass(progress);
      const barClass = subtaskProgressBarClass(progress);
      return (
        <div className="flex flex-col items-center gap-1">
          <span
            className={`text-xs font-semibold tabular-nums ${colorClass}`}
          >
            {label}
          </span>
          <div
            className="h-1 w-full min-w-[2.5rem] rounded-full bg-slate-200"
            role="progressbar"
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`Subtasks ${label} complete`}
          >
            <div
              className={`h-full rounded-full transition-[width] ${barClass}`}
              style={{ width: `${percent}%` }}
            />
          </div>
        </div>
      );
    }

    if (col.id === "area") {
      const tooltip = formatAreaTableTooltip(task.areaName, task.areaCode);
      return (
        <span title={tooltip} className="whitespace-nowrap">
          {formatAreaCodeOnly(task.areaCode)}
        </span>
      );
    }

    if (col.wrapTextCell) {
      return renderWrapTextCell(
        col.getValue(task),
        isCenterAlignedTableColumn(col)
      );
    }

    if (col.clampedComment) {
      return <ClampedComment text={col.getValue(task)} />;
    }

    if (col.wrapContent) {
      return (
        <div className={`${ui.tableCellWrap} ${col.innerClass ?? ""}`}>
          {col.getValue(task)}
        </div>
      );
    }

    return col.getValue(task);
  }

  function tableColumnPaddingClass(
    col: TableColumnDef,
    columnIndex: number,
    totalColumns: number
  ): string {
    if (col.id === "id") return "pl-3 pr-2";
    if (columnIndex === totalColumns - 1) return "pl-4 pr-6";
    return "";
  }

  function tableCellAlignClass(col: TableColumnDef): string {
    return tableColumnCellAlignClass(col);
  }

  const toggleOwnerFilter = useCallback((owner: string) => {
    setSummaryFilter(null);
    setFilters((prev) => ({
      ...prev,
      sbOwners: prev.sbOwners.includes(owner)
        ? prev.sbOwners.filter((value) => value !== owner)
        : [...prev.sbOwners, owner],
    }));
  }, []);

  const handleOwnerHover = useCallback((owner: string, event: MouseEvent) => {
    const normalized = owner.toLowerCase();
    if (event.shiftKey) {
      setLockedOwner(normalized);
    } else {
      setHoveredOwner(normalized);
    }
  }, []);

  const handleOwnerHoverEnd = useCallback(() => {
    setHoveredOwner(null);
  }, []);

  const activeOwner = lockedOwner || hoveredOwner;

  const openLinkModal = useCallback((task: Task) => {
    setLinkModalTask(task);
  }, []);

  const closeLinkModal = useCallback(() => {
    if (linksSaving) return;
    setLinkModalTask(null);
  }, [linksSaving]);

  const closeProjectLinksModal = useCallback(() => {
    if (projectLinksSaving) return;
    setProjectLinksModalOpen(false);
  }, [projectLinksSaving]);

  const handleSaveLinks = useCallback(
    async (links: TaskLink[]) => {
      if (!linkModalTask || !isInternalMode) return;

      setLinksSaving(true);
      try {
        const updated = await updateTask("internal", linkModalTask._uuid, {
          links,
        });
        setAllTasks((prev) =>
          prev.map((row) => (row._uuid === updated._uuid ? updated : row))
        );
        if (panelTask?._uuid === updated._uuid) {
          setPanelTask(updated);
        }
        const added = links.filter(
          (link) =>
            !(linkModalTask.links ?? []).some((existing) => existing.id === link.id)
        );
        for (const link of added) {
          try {
            await logTaskEvent(
              updated._uuid,
              "link_added",
              "Link Added",
              null,
              link.name || link.url
            );
          } catch {
            /* history is best-effort */
          }
        }
        setLinkModalTask(null);
      } finally {
        setLinksSaving(false);
      }
    },
    [isInternalMode, linkModalTask, panelTask]
  );

  const handleSaveProjectLinks = useCallback(
    async (links: TaskLink[]) => {
      if (!selectedProjectId || !showInternalAdmin) return;

      setProjectLinksSaving(true);
      try {
        const updated = await updateProjectLinks(selectedProjectId, links);
        updateProjectInList(updated);
        setProjectLinksModalOpen(false);
      } finally {
        setProjectLinksSaving(false);
      }
    },
    [selectedProjectId, showInternalAdmin, updateProjectInList]
  );

  const mergeTaskIntoList = useCallback((updated: Task) => {
    setAllTasks((prev) => {
      const exists = prev.some((row) => row._uuid === updated._uuid);
      const next = exists
        ? prev.map((row) => (row._uuid === updated._uuid ? updated : row))
        : [...prev, updated];
      return next.sort((a, b) => a.id - b.id);
    });
  }, []);

  const handleCreateSubtask = useCallback(
    async (parent: Task) => {
      const projectId = parent.project_id ?? selectedProjectId;
      if (!projectId) {
        throw new Error("Select a project before adding subtasks.");
      }

      setTaskActionError(null);
      const payload: TaskPayload = {
        Issue: "New Subtask",
        parent_task_id: parent._uuid,
        project_id: projectId,
        areaName: parent.areaName ?? undefined,
        areaCode: parent.areaCode ?? undefined,
        Responsible: parent.Responsible ?? undefined,
        status: parent.status ?? "Pending",
      };
      if (isInternalMode && parent.visibility_scope) {
        payload.visibility_scope = parent.visibility_scope;
      }
      const created = await createTask(mode, payload);
      setTaskActionError(null);
      mergeTaskIntoList(created);
      setExpandedParentIds((prev) => {
        const next = new Set(prev);
        for (const id of hierarchyExpandIds(parent, projectTasks)) {
          next.add(id);
        }
        return next;
      });
      try {
        await logTaskEvent(
          parent._uuid,
          "subtask_created",
          "Subtask Created",
          null,
          created.Issue ?? "New Subtask"
        );
      } catch {
        /* history is best-effort */
      }
    },
    [isInternalMode, mergeTaskIntoList, mode, projectTasks, selectedProjectId]
  );

  const handlePromoteSubtask = useCallback(
    async (subtask: Task) => {
      const previousParentId = subtask.parent_task_id ?? null;
      const oldParent = previousParentId
        ? projectTasks.find((row) => row._uuid === previousParentId)
        : null;
      const updated = await updateTask(mode, subtask._uuid, {
        parent_task_id: null,
      });
      mergeTaskIntoList(updated);
      setPanelTask((prev) =>
        prev != null && prev._uuid === updated._uuid ? updated : prev
      );
      try {
        await logTaskEvent(
          updated._uuid,
          "promoted_to_main",
          "Promoted to Main Task",
          oldParent ? taskHierarchyLabel(oldParent, projectTasks) : null,
          null
        );
      } catch {
        /* history is best-effort */
      }
      pushUndo({
        title: "Subtask promoted successfully",
        message: undoMessagePromote(subtask),
        onUndo: async () => {
          const restored = await updateTask(mode, subtask._uuid, {
            parent_task_id: previousParentId,
          });
          mergeTaskIntoList(restored);
          setPanelTask((prev) =>
            prev != null && prev._uuid === restored._uuid ? restored : prev
          );
        },
      });
    },
    [mergeTaskIntoList, mode, projectTasks, pushUndo]
  );

  const handleMoveToSubtask = useCallback(
    async (task: Task, parentTaskId: string) => {
      const parent = projectTasks.find((row) => row._uuid === parentTaskId);
      const updatePayload = { parent_task_id: parentTaskId };
      console.info("[move-under-task] handleMoveToSubtask start", {
        childTaskNumber: task.id,
        childTaskUuid: task._uuid,
        parentTaskNumber: parent?.id ?? null,
        parentTaskUuid: parentTaskId,
        updatePayload,
        sql: `UPDATE tasks SET parent_task_id = '${parentTaskId}' WHERE id = '${task._uuid}'`,
      });
      validateAssignParent(task, parentTaskId, projectTasks);
      const previousParentId = task.parent_task_id ?? null;
      const oldParent = previousParentId
        ? projectTasks.find((row) => row._uuid === previousParentId)
        : null;
      const isReparent =
        Boolean(previousParentId) && previousParentId !== parentTaskId;
      const updated = await updateTask(mode, task._uuid, updatePayload);
      mergeTaskIntoList(updated);
      setPanelTask((prev) =>
        prev != null && prev._uuid === updated._uuid ? updated : prev
      );
      setExpandedParentIds((prev) => {
        const next = new Set(prev);
        const parentTask = projectTasks.find((row) => row._uuid === parentTaskId);
        if (parentTask) {
          for (const id of hierarchyExpandIds(parentTask, projectTasks)) {
            next.add(id);
          }
        } else {
          next.add(parentTaskId);
        }
        return next;
      });
      console.info("[move-under-task] handleMoveToSubtask persisted, list refreshed", {
        childTaskNumber: updated.id,
        childTaskUuid: updated._uuid,
        newParentTaskUuid: updated.parent_task_id ?? null,
        supabaseResponse: updated,
      });
      try {
        if (isReparent) {
          await logTaskEvent(
            updated._uuid,
            "moved_subtask",
            "Moved Subtask",
            oldParent ? taskHierarchyLabel(oldParent, projectTasks) : null,
            parent ? taskHierarchyLabel(parent, projectTasks) : null
          );
        } else {
          await logTaskEvent(
            updated._uuid,
            "converted_to_subtask",
            "Converted to Subtask",
            null,
            parent ? taskHierarchyLabel(parent, projectTasks) : null
          );
        }
      } catch {
        /* history is best-effort */
      }
      if (parent) {
        const message =
          isReparent && oldParent
            ? undoMessageReparent(task, parent, oldParent)
            : undoMessageConvert(task, parent);
        pushUndo({
          title: "Task moved under parent successfully",
          message,
          onUndo: async () => {
            const restored = await updateTask(mode, task._uuid, {
              parent_task_id: previousParentId,
            });
            mergeTaskIntoList(restored);
            setPanelTask((prev) =>
              prev != null && prev._uuid === restored._uuid ? restored : prev
            );
            if (previousParentId) {
              setExpandedParentIds((prev) => {
                const next = new Set(prev);
                const parentTask = projectTasks.find(
                  (row) => row._uuid === previousParentId
                );
                if (parentTask) {
                  for (const id of hierarchyExpandIds(parentTask, projectTasks)) {
                    next.add(id);
                  }
                } else {
                  next.add(previousParentId);
                }
                return next;
              });
            }
          },
        });
      }
    },
    [mergeTaskIntoList, mode, projectTasks, pushUndo]
  );

  const openParentPicker = useCallback(
    (mode: ParentTaskPickerMode, task: Task | null, tasks: Task[] = []) => {
      setPickerMode(mode);
      setPickerTask(task);
      setPickerTasks(tasks);
      setPickerError(null);
      setPickerOpen(true);
    },
    []
  );

  const pickerCandidates = useMemo(() => {
    if (pickerMode === "bulk" && pickerTasks.length > 0) {
      return listBulkParentCandidates(projectTasks, pickerTasks);
    }
    if (!pickerTask) return [];
    return listParentTaskCandidates(projectTasks, pickerTask, {
      excludeParentId:
        pickerMode === "reparent" ? pickerTask.parent_task_id : null,
    });
  }, [pickerMode, pickerTask, pickerTasks, projectTasks]);

  const handleConfirmParentPicker = useCallback(
    async (parentTaskId: string) => {
      setPickerLoading(true);
      setPickerError(null);
      try {
        if (pickerMode === "bulk") {
          const undoEntries = pickerTasks.map((task) => ({
            taskUuid: task._uuid,
            previousParentId: task.parent_task_id ?? null,
          }));
          for (const task of pickerTasks) {
            validateAssignParent(task, parentTaskId, projectTasks);
          }
          const updatedRows = await updateTasksBulk(
            mode,
            pickerTasks.map((task) => task._uuid),
            { parent_task_id: parentTaskId }
          );
          const parent = projectTasks.find((row) => row._uuid === parentTaskId);
          for (const updated of updatedRows) {
            mergeTaskIntoList(updated);
            try {
              await logTaskEvent(
                updated._uuid,
                "converted_to_subtask",
                "Converted to Subtask",
                null,
                parent ? taskHierarchyLabel(parent, projectTasks) : null
              );
            } catch {
              /* best-effort */
            }
          }
          setExpandedParentIds((prev) => {
            const next = new Set(prev);
            const parentTask = projectTasks.find(
              (row) => row._uuid === parentTaskId
            );
            if (parentTask) {
              for (const id of hierarchyExpandIds(parentTask, projectTasks)) {
                next.add(id);
              }
            } else {
              next.add(parentTaskId);
            }
            return next;
          });
          if (parent) {
            pushUndo({
              title:
                pickerTasks.length === 1
                  ? "Task moved under parent successfully"
                  : "Tasks moved under parent successfully",
              message: undoMessageBulk(pickerTasks.length, parent),
              onUndo: async () => {
                for (const entry of undoEntries) {
                  const restored = await updateTask(mode, entry.taskUuid, {
                    parent_task_id: entry.previousParentId,
                  });
                  mergeTaskIntoList(restored);
                  setPanelTask((prev) =>
                    prev != null && prev._uuid === restored._uuid
                      ? restored
                      : prev
                  );
                  const previousParentId = entry.previousParentId;
                  if (previousParentId) {
                    setExpandedParentIds((prev) => {
                      const next = new Set(prev);
                      const parentTask = projectTasks.find(
                        (row) => row._uuid === previousParentId
                      );
                      if (parentTask) {
                        for (const id of hierarchyExpandIds(
                          parentTask,
                          projectTasks
                        )) {
                          next.add(id);
                        }
                      } else {
                        next.add(previousParentId);
                      }
                      return next;
                    });
                  }
                }
              },
            });
          }
          clearSelection();
        } else if (pickerTask) {
          await handleMoveToSubtask(pickerTask, parentTaskId);
        }
        setPickerOpen(false);
      } catch (err) {
        setPickerError(
          err instanceof Error ? err.message : "Hierarchy update failed."
        );
      } finally {
        setPickerLoading(false);
      }
    },
    [
      clearSelection,
      handleMoveToSubtask,
      mergeTaskIntoList,
      mode,
      pickerMode,
      pickerTask,
      pickerTasks,
      projectTasks,
      pushUndo,
    ]
  );

  const handleWorkspaceUndo = useCallback(async () => {
    if (undoAction) {
      try {
        await performActionUndo();
      } catch (err) {
        setPickerError(
          err instanceof Error ? err.message : "Could not undo that change."
        );
      }
      return;
    }
    const { entry, stack } = popInlineUndo(inlineUndoRef.current);
    if (!entry) return;
    inlineUndoRef.current = stack;
    const targetTask = allTasksRef.current.find(
      (t) => t._uuid === entry.taskUuid
    );
    if (!targetTask) return;
    await handleInlineFieldUpdate(
      targetTask,
      entry.fieldName,
      entry.previousValue,
      { recordUndo: false }
    );
  }, [handleInlineFieldUpdate, performActionUndo, undoAction]);

  const handleWorkspaceRedo = useCallback(async () => {
    const { entry, stack } = popInlineRedo(inlineUndoRef.current);
    if (!entry) return;
    inlineUndoRef.current = stack;
    const targetTask = allTasksRef.current.find(
      (t) => t._uuid === entry.taskUuid
    );
    if (!targetTask) return;
    await handleInlineFieldUpdate(
      targetTask,
      entry.fieldName,
      entry.nextValue,
      { recordUndo: false }
    );
  }, [handleInlineFieldUpdate]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!canEditTasks) return;
      if (isEditableTarget(event.target)) return;

      const command = resolveKeyboardCommand(event);
      if (command === "undo") {
        // Toast actions (delete / hierarchy / board) win even with the panel open.
        if (undoAction) {
          event.preventDefault();
          void handleWorkspaceUndo();
          return;
        }
        if (panelTask !== undefined) return;
        if (inlineUndoRef.current.past.length === 0) return;
        event.preventDefault();
        void handleWorkspaceUndo();
        return;
      }
      if (command === "redo") {
        if (panelTask !== undefined) return;
        if (inlineUndoRef.current.future.length === 0) return;
        event.preventDefault();
        void handleWorkspaceRedo();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    canEditTasks,
    handleWorkspaceRedo,
    handleWorkspaceUndo,
    panelTask,
    undoAction,
  ]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) return;
      if (!canEditTasks || !isInternalMode || !panelTask) return;

      const key = event.key.toLowerCase();
      if (key === "m" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        if (
          panelTask.parent_task_id &&
          canReparentSubtask(panelTask, projectTasks)
        ) {
          openParentPicker("reparent", panelTask);
        } else if (canMoveTaskToSubtask(panelTask, projectTasks)) {
          openParentPicker("convert", panelTask);
        }
        return;
      }

      if (key === "p" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        if (panelTask.parent_task_id) {
          event.preventDefault();
          void handlePromoteSubtask(panelTask);
        }
        return;
      }

      if (key === "s" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        void handleCreateSubtask(panelTask);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    canEditTasks,
    handleCreateSubtask,
    handlePromoteSubtask,
    isInternalMode,
    openParentPicker,
    panelTask,
    projectTasks,
  ]);

  const handleDragDropConfirm = useCallback(async () => {
    if (!dragConfirm) return;
    setDragMoveError(null);
    try {
      await handleMoveToSubtask(dragConfirm.task, dragConfirm.parent._uuid);
      setTaskActionError(null);
      setDragConfirm(null);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Could not move task.";
      setDragMoveError(message);
      setTaskActionError(message);
    }
  }, [dragConfirm, handleMoveToSubtask]);

  const handleToggleSubtaskComplete = useCallback(
    async (subtask: Task) => {
      const complete = isSubtaskComplete(subtask);
      if (!complete) {
        const check = canStartTaskWithDependencies(
          subtask,
          projectTasks,
          projectDependencies
        );
        if (!check.allowed) {
          const message =
            check.reason ??
            "Cannot complete this subtask until its predecessor tasks are completed.";
          setTaskActionError(message);
          throw new Error(message);
        }
      }
      const updated = await updateTask(mode, subtask._uuid, {
        status: complete ? "Pending" : "Complete",
        "Date Completed": complete ? "" : todayIso(),
      });
      mergeTaskIntoList(updated);
      setPanelTask((prev) =>
        prev != null && prev._uuid === updated._uuid ? updated : prev
      );
    },
    [mergeTaskIntoList, mode, projectDependencies, projectTasks]
  );

  const handleOpenSubtask = useCallback((task: Task) => {
    setPanelTask(task);
  }, []);

  const handleImportedTasks = useCallback((created: Task[]) => {
    setAllTasks((prev) =>
      [...prev, ...created].sort((a, b) => a.id - b.id)
    );
  }, []);

  const applySummaryFilter = useCallback((key: SummaryFilterKey) => {
    const {
      filters: patch,
      showRecentOnly: recent,
      clientActivityOnly: clientOnly,
      attentionOnly: attention,
      waitingOnly: waiting,
      myTasksOnly: mine,
      unacknowledgedOnly: unacked,
    } = summaryFilterPatch(key);
    setShowRecentOnly(recent);
    setClientActivityOnly(Boolean(clientOnly));
    setAttentionOnly(Boolean(attention));
    setWaitingOnly(Boolean(waiting));
    setMyTasksOnly(Boolean(mine));
    setUnacknowledgedOnly(Boolean(unacked));
    setSummaryFilter(key);
    setFilters({
      ...EMPTY_FILTERS,
      sbOwners: [],
      ...patch,
    });
  }, []);

  const handleSummaryFilterClick = useCallback(
    (key: SummaryFilterKey) => {
      if (key === "all") {
        applySummaryFilter("all");
        return;
      }
      if (summaryFilter === key) {
        setSummaryFilter(null);
        setShowRecentOnly(false);
        setClientActivityOnly(false);
        setAttentionOnly(false);
        setWaitingOnly(false);
        setMyTasksOnly(false);
        setUnacknowledgedOnly(false);
        setFilters({ ...EMPTY_FILTERS, sbOwners: [] });
        return;
      }
      applySummaryFilter(key);
    },
    [summaryFilter, applySummaryFilter]
  );

  function clearFilters() {
    const keepAllStatuses = filters.status === CLIENT_STATUS_FILTER_ALL;
    setShowRecentOnly(false);
    setClientActivityOnly(false);
    setAttentionOnly(false);
    setWaitingOnly(false);
    setMyTasksOnly(false);
    setUnacknowledgedOnly(false);
    setSummaryFilter(keepAllStatuses ? "all" : null);
    setFilters({
      ...EMPTY_FILTERS,
      sbOwners: [],
      status: keepAllStatuses ? CLIENT_STATUS_FILTER_ALL : "",
    });
  }

  const handleColumnMultiFilterChange = useCallback(
    (columnId: string, selected: string[]) => {
      setSummaryFilter(null);
      setFilters((prev) => ({
        ...prev,
        columnMultiFilters: {
          ...prev.columnMultiFilters,
          [columnId]: selected,
        },
      }));
    },
    []
  );

  const clearSummaryFilter = useCallback(() => {
    if (!summaryFilter) return;
    setSummaryFilter(null);
    setShowRecentOnly(false);
    setClientActivityOnly(false);
    setAttentionOnly(false);
    setWaitingOnly(false);
    setMyTasksOnly(false);
    setUnacknowledgedOnly(false);
    setFilters({ ...EMPTY_FILTERS, sbOwners: [] });
  }, [summaryFilter]);

  const handleHeaderSort = useCallback((columnId: string) => {
    const sort = cycleColumnSort(columnId, filters.sort || "id");
    if (sort !== "execution") setSequenceMode(false);
    setFilters((prev) => ({ ...prev, sort }));
  }, [filters.sort]);

  const sequenceViewRestricted =
    showRecentOnly ||
    clientActivityOnly ||
    attentionOnly ||
    waitingOnly ||
    myTasksOnly ||
    unacknowledgedOnly;

  const applyExecutionPlan = useCallback(
    async (
      movedId: string,
      beforeId: string | null,
      direction?: "up" | "down"
    ) => {
      const blocked = executionReorderBlockedReason({
        filters,
        groupByArea,
        viewRestricted: sequenceViewRestricted,
      });
      if (blocked) {
        setSequenceError(blocked);
        return;
      }

      const previousRanks = new Map(
        projectTasks.map((task) => [task._uuid, task.execution_rank ?? null])
      );
      try {
        const plan = direction
          ? planSiblingMove(
              projectTasks,
              projectDependencies,
              movedId,
              direction
            )
          : planSiblingReorder(
              projectTasks,
              projectDependencies,
              movedId,
              beforeId
            );
        if (!plan.changed) return;

        const rankById = new Map(
          plan.updates.map((update) => [update.taskId, update.execution_rank])
        );
        setAllTasks((prev) =>
          prev.map((row) => {
            const rank = rankById.get(row._uuid);
            return rank == null ? row : { ...row, execution_rank: rank };
          })
        );
        await saveExecutionRanks(plan.updates);
        const nextRank = rankById.get(movedId);
        const previous = previousRanks.get(movedId);
        await logSingleTaskFieldChange(
          movedId,
          "Execution order",
          previous == null ? null : String(previous),
          nextRank == null ? null : String(nextRank)
        );
        setSequenceError(null);
      } catch (err) {
        setAllTasks((prev) =>
          prev.map((row) => {
            if (!previousRanks.has(row._uuid)) return row;
            return {
              ...row,
              execution_rank: previousRanks.get(row._uuid) ?? null,
            };
          })
        );
        setSequenceError(
          err instanceof Error ? err.message : "Could not save the sequence."
        );
      }
    },
    [
      filters,
      groupByArea,
      sequenceViewRestricted,
      projectTasks,
      projectDependencies,
    ]
  );

  const toggleSequenceMode = useCallback(() => {
    if (sequenceMode) {
      setSequenceMode(false);
      setSequenceError(null);
      return;
    }
    const blocked = executionReorderBlockedReason({
      filters,
      groupByArea: false,
      viewRestricted: sequenceViewRestricted,
    });
    if (blocked) {
      setSequenceError(blocked);
      return;
    }
    setGroupByArea(false);
    persistGroupByArea(false);
    setFilters((prev) => ({ ...prev, sort: "execution" }));
    setSequenceMode(true);
    setSequenceError(null);
  }, [sequenceMode, filters, sequenceViewRestricted]);

  const handleSearchQueryChange = useCallback((query: string) => {
    if (query.trim()) {
      setSummaryFilter((prev) => (prev === "all" ? null : prev));
    }
    setFilters((prev) => ({ ...prev, searchQuery: query }));
  }, []);

  const activeFilterChips = useMemo(
    () => buildActiveFilterChips(filters, mode),
    [filters, mode]
  );

  const activeKpiFilter = useMemo(
    () =>
      resolveActiveSummaryFilter({
        summaryFilter,
        status: filters.status,
        activeChipCount: activeFilterChips.length,
        hasQuickFlag: sequenceViewRestricted,
      }),
    [
      summaryFilter,
      filters.status,
      activeFilterChips.length,
      sequenceViewRestricted,
    ]
  );

  const handleRemoveFilterChip = useCallback((chipKey: string) => {
    setFilters((prev) => removeFilterChip(prev, chipKey));
  }, []);

  const headerTitle = useMemo(() => viewModeLabel(mode), [mode]);

  const projectChromeContent = (
    <div className={ui.workspaceStackCompact}>
      <section className="no-print rounded-lg border border-border/70 bg-surface shadow-sm">
        <ProjectToolbar
          embedded
          projects={projects}
          selectedProjectId={selectedProjectId}
          readOnly={projectReadOnly}
          loading={projectsLoading}
          isInternal={showInternalAdmin}
          shareLoading={shareProjectLoading}
          inviteLoading={inviteProjectLoading}
          actionError={projectActionError}
          onSelectProject={handleSelectProject}
          onCreateProject={
            showInternalAdmin ? () => setCreateProjectOpen(true) : undefined
          }
          onShareProject={
            showInternalAdmin ? () => void handleShareProject() : undefined
          }
          onInviteUser={
            showInternalAdmin
              ? (email) => void handleInviteUser(email)
              : undefined
          }
          workspaceContext={
            selectedProject ? (
              <ProjectWorkspaceBar
                inlineContext
                project={selectedProject}
                stats={projectStats}
                loading={loading}
                showHomeLink={isInternalMode}
                viewToggle={
                  <ViewModeSwitch
                    variant="workspace"
                    currentMode={mode}
                    userRole={userRole}
                    projectId={selectedProjectId}
                    allowClientView={isProjectShared}
                  />
                }
                dashboard={
                  <ProjectKpiBar
                    inline
                    stats={projectStats}
                    waitingCount={attentionStats?.unansweredComments ?? 0}
                    loading={loading}
                    activeFilter={activeKpiFilter}
                    onFilterClick={handleSummaryFilterClick}
                    showRowHighlightLegend={viewMode === "table"}
                  />
                }
              />
            ) : undefined
          }
        />

        {projectReadOnly ? <ArchivedReadOnlyBanner /> : null}
      </section>
    </div>
  );

  const workspaceControlsBlock =
    focusMode ? (
      <div className="shrink-0">
        <TaskWorkspaceFocusBar onExit={() => setFocusMode(false)} />
      </div>
    ) : (
      <div className="task-workspace-controls shrink-0 bg-surface">
        <TaskWorkspaceToolbar
          mode={mode}
          visibleTasks={visibleTasks}
          disabled={loading}
          focusMode={focusMode}
          isFullscreen={isFullscreen}
          onToggleFocus={toggleFocusMode}
          onToggleFullscreen={() => void toggleFullscreen()}
          onOpenShortcutsHelp={() => setShortcutsModalOpen(true)}
          onNewTask={canCreateTasks ? openNewPanel : undefined}
          sequenceMode={sequenceMode}
          onToggleSequence={
            isInternalMode && canEditTasks && viewMode === "table"
              ? toggleSequenceMode
              : undefined
          }
          onPrint={() => window.print()}
          onClearFilters={clearFilters}
          searchQuery={filters.searchQuery ?? ""}
          onSearchQueryChange={handleSearchQueryChange}
          activeFilterChips={activeFilterChips}
          onRemoveFilterChip={handleRemoveFilterChip}
          viewMode={viewMode}
          onViewModeChange={(view) => {
            if (view !== "table") {
              setSequenceMode(false);
              setSequenceError(null);
            }
            setViewMode(view);
          }}
          showBlueprintTab={isInternalMode}
          isProjectShared={isProjectShared}
          showColumnToggle={viewMode === "table"}
          showOptionalColumns={showOptionalColumns}
          showClientColumns={showClientColumns}
          onToggleOptionalColumns={(next) => {
            setShowOptionalColumns(next);
            persistShowOptionalColumns(next);
          }}
          onToggleClientColumns={(next) => {
            setShowClientColumns(next);
            persistShowClientColumns(next);
            persistShowClientPanelFields(next);
          }}
          orderedColumns={orderedTableColumns}
          columnGroups={columnLayout.groups}
          onMoveColumn={handleMoveColumn}
          onAssignColumnGroup={handleAssignColumnGroup}
          onToggleGroupCollapsed={handleToggleColumnGroup}
          onAddColumnGroup={handleAddColumnGroup}
          onRemoveColumnGroup={handleRemoveColumnGroup}
          onResetColumnLayout={handleResetColumnLayout}
          onApplyColumnPreset={handleApplyColumnPreset}
          clientQuickFilters={
            mode === "client"
              ? {
                  activeFilter: summaryFilter,
                  unacknowledgedCount: clientUnacknowledgedCount,
                  myTasksCount: clientMyTasksCount,
                  overdueCount: projectStats.overdue,
                  dueThisWeekCount: projectStats.dueThisWeek,
                  onSelectFilter: handleSummaryFilterClick,
                }
              : undefined
          }
        />
      </div>
    );

  return (
    <FullscreenOverlayProvider
      isFullscreen={isFullscreen}
      overlayElement={fullscreenOverlayElement}
    >
      <LinksEditorModal
        open={linkModalTask != null}
        title={
          linkModalTask
            ? `Task links — ${linkModalTask.Issue || `Task #${linkModalTask.id}`}`
            : "Task links"
        }
        links={linkModalTask?.links ?? []}
        readOnly={!isInternalMode}
        saving={linksSaving}
        onClose={closeLinkModal}
        onSave={handleSaveLinks}
      />

      <LinksEditorModal
        open={projectLinksModalOpen && selectedProject != null}
        title={
          selectedProject
            ? `Project links — ${selectedProject.name}`
            : "Project links"
        }
        links={selectedProject?.links ?? []}
        readOnly={!showInternalAdmin}
        saving={projectLinksSaving}
        onClose={closeProjectLinksModal}
        onSave={handleSaveProjectLinks}
      />

      {showInternalAdmin ? (
        <TaskImportModal
          open={importModalOpen}
          projectId={selectedProjectId}
          onClose={() => setImportModalOpen(false)}
          onImported={handleImportedTasks}
        />
      ) : null}

      <KeyboardShortcutsModal
        open={shortcutsModalOpen}
        onClose={() => setShortcutsModalOpen(false)}
        isInternal={isInternalMode}
      />

      <AppShell
        fullWidth
        lockViewport={useTableViewportLayout}
        pageTitle={headerTitle}
        pageDescription={subtitle ?? viewModeDescription(mode)}
        userEmail={userEmail}
        userRole={userRole}
        headerToolbar={
          <div className="flex flex-wrap items-center gap-2">
            {!selectedProject ? (
              <ViewModeSwitch
                currentMode={mode}
                userRole={userRole}
                projectId={selectedProjectId}
              />
            ) : null}
            {isInternalMode ? (
              <Link href="/today" className={ui.btnHeader}>
                Today
              </Link>
            ) : null}
          </div>
        }
        headerActions={
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={openNewPanel}
              disabled={!canCreateTasks}
              className={ui.btnHeaderPrimary}
              title={
                canCreateTasks
                  ? undefined
                  : "Select a project before creating tasks"
              }
            >
              + New Task
            </button>
            {showInternalAdmin ? (
              <button
                type="button"
                onClick={() => {
                  if (!selectedProjectId) {
                    setProjectActionError(
                      "Select or create a project before importing tasks."
                    );
                    return;
                  }
                  setImportModalOpen(true);
                }}
                disabled={!canCreateTasks}
                className={ui.btnHeader}
              >
                Import CSV/Excel
              </button>
            ) : null}
            {backHref ? (
              <Link href={backHref} className={ui.btnHeader}>
                Back to dashboard
              </Link>
            ) : null}
          </div>
        }
      >
        {loadError ? (
          <div className={`no-print ${ui.alertError}`}>{loadError}</div>
        ) : null}
        {taskActionError ? (
          <div className={`no-print ${ui.alertError}`}>{taskActionError}</div>
        ) : null}

        {mode === "client" && canUseInternalTools ? (
          <ClientViewModeBanner
            mode={mode}
            isPreview
          />
        ) : null}

        <div
          className={useTableViewportLayout ? "task-workspace-table-layout" : undefined}
        >
        {useTableViewportLayout ? (
          <div
            className={`task-workspace-sticky-pin shrink-0 ${
              focusMode ? "task-workspace-sticky-pin--focus" : ""
            }`}
          >
            {!focusMode ? (
              <div className="task-workspace-project-chrome">
                {projectChromeContent}
              </div>
            ) : null}
            {summaryFilter &&
            shouldShowSummaryFilterBanner(summaryFilter) &&
            !focusMode ? (
              <div className="task-workspace-summary-pin px-2 pb-1">
                <SummaryFilterBanner
                  filterKey={summaryFilter}
                  onClear={clearSummaryFilter}
                />
              </div>
            ) : null}
            {showTaskWorkspace ? workspaceControlsBlock : null}
          </div>
        ) : (
          <div
            className={`task-workspace-project-chrome ${focusMode ? "hidden" : ""}`}
          >
            {projectChromeContent}
          </div>
        )}

        {!hasActiveProject && !projectsLoading ? (
          <NoProjectSelectedState
            isInternal={showInternalAdmin}
            hasProjects={projects.length > 0}
            dashboardHref={backHref ?? "/dashboard"}
          />
        ) : null}

        {hasActiveProject &&
        !projectsLoading &&
        !loading &&
        projectTasks.length === 0 ? (
          <NoTasksYetState
            onAddTask={openNewPanel}
            disabled={!canCreateTasks}
          />
        ) : null}

        {summaryFilter &&
        shouldShowSummaryFilterBanner(summaryFilter) &&
        !focusMode &&
        !useTableViewportLayout ? (
          <div className="mb-2">
            <SummaryFilterBanner
              filterKey={summaryFilter}
              onClear={clearSummaryFilter}
            />
          </div>
        ) : null}

        {showTaskWorkspace ? (
          <>
        <div
          ref={fullscreenRef}
          className={`task-fullscreen-host ${focusMode ? "task-workspace-focus" : ""}`}
        >
        <section
          id="print-area"
          className={`${ui.card} task-fullscreen-workspace`}
        >
          <div className="hidden print:block print-header px-6 pb-4 pt-6">
            <h1 className="text-xl font-bold text-black">
              {selectedProject?.name ?? titleProp ?? viewModeLabel(mode)}
            </h1>
            <p className="mt-1 text-sm text-black">
              {subtitle ||
                (userEmail
                  ? `Signed in as ${userEmail}${userRole ? ` (${userRole})` : ""}`
                  : "")}
            </p>
            <p className="mt-2 text-sm text-black">{filterSummary}</p>
            <p className="mt-1 text-xs text-black">Printed {printDate || ""}</p>
          </div>

          {!useTableViewportLayout ? workspaceControlsBlock : null}

          {viewMode === "blueprint" ? (
            <ProjectBlueprintView
              project={selectedProject}
              tasks={projectTasks}
              loading={loading}
              onImportMissingTemplateTask={
                canEditTasks && isInternalMode && selectedProjectId
                  ? async (tt) => {
                      const created = await createTask(mode, {
                        project_id: selectedProjectId,
                        Issue: tt.title,
                        "CE Comments": tt.description ?? null,
                        areaName: tt.area_name ?? null,
                        areaCode: tt.area_code ?? null,
                        Priority: tt.priority ?? "Medium",
                        "SB Priority": tt.priority ?? "Medium",
                        visibility_scope:
                          tt.visibility_scope === "internal"
                            ? "internal"
                            : "internal_client",
                        is_milestone: Boolean(tt.is_milestone),
                        is_critical: Boolean(tt.is_critical),
                        template_notes: tt.template_notes ?? null,
                      });
                      setAllTasks((prev) => [...prev, created]);
                    }
                  : undefined
              }
            />
          ) : viewMode === "board" ? (
            loading ? (
              <p className="px-6 py-12 text-center text-sm text-muted print:hidden">
                Loading tasks…
              </p>
            ) : (
              <BoardView
                tasks={visibleTasks}
                allTasks={projectTasks}
                dependencies={projectDependencies}
                mode={mode}
                isProjectShared={isProjectShared}
                showClientFields={isProjectShared && showClientColumns}
                canEdit={canEditTasks}
                buckets={projectBuckets}
                labels={projectLabels}
                onSelectTask={openPanel}
                onMoveTask={handleBoardMove}
                onQuickAdd={handleBoardQuickAdd}
                onCreateBucket={
                  canEditTasks ? handleCreateBoardBucket : undefined
                }
                onToggleTaskLabel={
                  canEditTasks ? handleToggleTaskLabel : undefined
                }
                onToggleSubtaskComplete={
                  canEditTasks ? handleToggleSubtaskComplete : undefined
                }
                onCreateSubtask={
                  canEditTasks && isInternalMode ? handleCreateSubtask : undefined
                }
              />
            )
          ) : viewMode === "charts" ? (
            loading ? (
              <p className="px-6 py-12 text-center text-sm text-muted print:hidden">
                Loading tasks…
              </p>
            ) : (
              <ChartsView
                tasks={visibleTasks}
                buckets={projectBuckets}
                labels={projectLabels}
              />
            )
          ) : viewMode === "gantt" ? (
            loading ? (
              <p className="px-6 py-12 text-center text-sm text-muted print:hidden">
                Loading tasks…
              </p>
            ) : (
              <GanttView
                tasks={filteredMainTasksForView}
                allTasks={projectTasks}
                dependencies={projectDependencies}
                onSelectTask={openPanel}
                onScheduleChange={
                  canEditTasks ? handleGanttScheduleChange : undefined
                }
                readOnly={!canEditTasks}
              />
            )
          ) : viewMode === "schedule" || viewMode === "calendar" ? (
            loading ? (
              <p className="px-6 py-12 text-center text-sm text-muted print:hidden">
                Loading tasks…
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-3 border-b border-border px-6 py-3 print:hidden">
                  <div>
                    <p className="text-sm font-semibold text-primary">
                      {viewMode === "schedule" ? "Schedule" : "Calendar"}
                    </p>
                    <p className="text-xs text-muted">
                      Month view of task dates
                    </p>
                  </div>
                  <label className="flex items-center gap-2 text-sm text-primary/80">
                    <span className="font-medium">Dates</span>
                    <select
                      value={calendarDateMode}
                      onChange={(event) =>
                        setCalendarDateMode(event.target.value as CalendarDateMode)
                      }
                      className={ui.filterToolbarSelect}
                      aria-label="Schedule date type"
                    >
                      <option value="due">Due Date</option>
                      <option value="intervention">Intervention Date</option>
                      <option value="completed">Completed Date</option>
                    </select>
                  </label>
                  <span className="text-sm text-muted">
                    Showing: {CALENDAR_DATE_MODE_LABELS[calendarDateMode]} dates
                  </span>
                </div>
                <CalendarView
                  tasks={visibleTasks}
                  dateMode={calendarDateMode}
                  onSelectTask={openPanel}
                />
              </>
            )
          ) : (
            <div className="task-workspace-table-body">
          <FloatingBulkActionBar
            selectedCount={selectedIds.size}
            isInternalMode={isInternalMode}
            canEditTasks={canEditTasks}
            hasProject={Boolean(selectedProjectId)}
            bulkApplying={bulkApplying}
            bulkProgressCompleted={bulkProgressCompleted}
            bulkProgressTotal={bulkProgressTotal}
            bulkStatusValue={bulkStatusValue}
            bulkStatusOptions={bulkStatusOptions}
            bulkPriorityValue={bulkPriorityValue}
            canBulkMoveHierarchy={bulkHierarchyCandidates.length > 0}
            bulkActionError={bulkActionError}
            onBulkStatusChange={(val) => {
              setBulkStatusValue(val);
              if (val) {
                void applyBulkField(
                  isInternalMode ? "SB Status" : "status",
                  val
                );
              }
            }}
            onApplyBulkStatus={() =>
              void applyBulkField(
                isInternalMode ? "SB Status" : "status",
                bulkStatusValue
              )
            }
            onBulkPriorityChange={(val) => {
              setBulkPriorityValue(val);
              if (val) {
                void applyBulkField("Priority", val);
              }
            }}
            onApplyBulkPriority={() =>
              void applyBulkField("Priority", bulkPriorityValue)
            }
            onOpenBulkMoveUnderTask={() =>
              openParentPicker("bulk", null, bulkHierarchyCandidates)
            }
            onOpenBulkDelete={() => {
              setBulkActionError(null);
              setBulkDeleteConfirmOpen(true);
            }}
            onOpenRenumber={() => {
              setBulkActionError(null);
              setRenumberConfirmOpen(true);
            }}
            onClearSelection={clearSelection}
          />

          {isInternalMode && (sequenceMode || sequenceError) ? (
            <p
              className={`mx-3 mt-2 rounded-md px-3 py-2 text-xs ${
                sequenceError
                  ? "bg-red-50 text-red-800"
                  : "bg-accent/10 text-primary"
              }`}
              role={sequenceError ? "alert" : "status"}
            >
              {sequenceError ??
                "Drag a row onto another open task in the same group, or use the arrows. Completed tasks stay at the end. A task cannot move ahead of one it waits on."}
            </p>
          ) : null}

          <div
            ref={tableScrollRef}
            tabIndex={viewMode === "table" ? 0 : undefined}
            className={`${ui.tableScroll} outline-none ${
              useTableViewportLayout ? "task-table-scroll-flex" : ""
            } ${
              isFullscreen && viewMode === "table" ? "task-table-scroll-fullscreen" : ""
            }`}
            style={
              !useTableViewportLayout && tableScrollMaxHeight != null
                ? { maxHeight: `${tableScrollMaxHeight}px` }
                : undefined
            }
          >
            <table
              className="task-table-grid border-separate border-spacing-0 text-xs"
              style={{
                tableLayout: "fixed",
                width: `${tableMinWidth}px`,
                minWidth: `${tableMinWidth}px`,
              }}
            >
              <colgroup>
                <col style={{ width: "40px" }} />
                {tableColumns.map((col) => (
                  <col
                    key={col.id}
                    style={{ width: `${getColumnWidth(col.id)}px` }}
                  />
                ))}
              </colgroup>
              <thead className={`${ui.tableHead} task-table-sticky-header print:bg-white`}>
                <TaskTableHeader
                  tableColumns={tableColumns}
                  groupSegments={columnGroupSegments}
                  onToggleColumnGroup={handleToggleColumnGroup}
                  onMoveColumn={handleMoveColumn}
                  isInternal={isInternalMode}
                  filters={filters}
                  filterSourceTasks={tableTasks}
                  columnFilterContext={columnFilterContext}
                  allVisibleSelected={allVisibleSelected}
                  selectAllRef={selectAllRef}
                  onToggleSelectAll={toggleSelectAllVisible}
                  onColumnMultiFilterChange={handleColumnMultiFilterChange}
                  onToggleSort={handleHeaderSort}
                  getColumnWidth={getColumnWidth}
                  onStartColumnResize={startColumnResize}
                  onFitColumnToContent={fitColumnToContent}
                  tableColumnPaddingClass={tableColumnPaddingClass}
                  groupByArea={groupByArea}
                  onToggleGroupByArea={toggleGroupByArea}
                  onAreaSortAscending={handleAreaSortAscending}
                  onAreaSortDescending={handleAreaSortDescending}
                />
              </thead>
              <tbody>
                {loading || projectsLoading ? (
                  <tr className="border-b border-slate-200 last:border-b-0">
                    <td colSpan={tableColSpan} className={`${ui.tableCell} py-8 pl-6 pr-6 text-center text-muted`}>
                      Loading tasks…
                    </td>
                  </tr>
                ) : visibleTasks.length === 0 ? (
                  <tr className="border-b border-slate-200 last:border-b-0">
                    <td colSpan={tableColSpan} className={`${ui.tableCell} py-8 pl-6 pr-6 text-center text-muted`}>
                      No tasks match the current filters.
                    </td>
                  </tr>
                ) : (
                  tableDisplayRows.map((row) => {
                    if (row.type === "group") {
                      return (
                        <AreaGroupHeaderRow
                          key={`area-group-${row.key}`}
                          label={row.label}
                          count={row.count}
                          collapsed={row.collapsed}
                          colSpan={tableColSpan}
                          onToggle={() => toggleAreaGroupCollapsed(row.key)}
                        />
                      );
                    }

                    const task = row.task;
                    const panelSelected =
                      panelTask != null && panelTask.id === task.id;
                    const bulkSelected = selectedIds.has(task._uuid);
                    const taskRecentlyUpdated = isRecentTask(task);
                    const rowHighlight = taskRowHighlightClass(
                      task,
                      taskRecentlyUpdated
                    );
                    const taskOwners = parseSbOwners(task["SB Owner"]).map(
                      (owner) => owner.toLowerCase()
                    );
                    const isOwnerHovered =
                      activeOwner != null && taskOwners.includes(activeOwner);
                    const isDropTarget =
                      dropTargetId === task._uuid &&
                      draggedTaskRef.current != null &&
                      draggedTaskRef.current._uuid !== task._uuid;
                    const isSubtaskRow = Boolean(task.parent_task_id);
                    return (
                      <tr
                        key={task._uuid}
                        draggable={
                          sequenceMode
                            ? canEditTasks &&
                              isInternalMode &&
                              !isClosedForSequence(task)
                            : canEditTasks &&
                              isInternalMode &&
                              (canMoveTaskToSubtask(task, projectTasks) ||
                                Boolean(task.parent_task_id))
                        }
                        onDragStart={(event) => {
                          if (!canEditTasks || !isInternalMode) return;
                          draggedTaskRef.current = task;
                          event.dataTransfer.effectAllowed = "move";
                          event.dataTransfer.setData(
                            "text/plain",
                            task._uuid
                          );
                        }}
                        onDragEnd={() => {
                          draggedTaskRef.current = null;
                          setDropTargetId(null);
                        }}
                        onDragOver={(event) => {
                          if (
                            !canEditTasks ||
                            !isInternalMode ||
                            !draggedTaskRef.current ||
                            draggedTaskRef.current._uuid === task._uuid
                          ) {
                            return;
                          }
                          event.preventDefault();
                          setDropTargetId(task._uuid);
                        }}
                        onDragLeave={() => {
                          if (dropTargetId === task._uuid) {
                            setDropTargetId(null);
                          }
                        }}
                        onDrop={(event) => {
                          event.preventDefault();
                          const dragged = draggedTaskRef.current;
                          setDropTargetId(null);
                          draggedTaskRef.current = null;
                          if (!dragged || dragged._uuid === task._uuid) {
                            return;
                          }
                          if (sequenceMode) {
                            void applyExecutionPlan(dragged._uuid, task._uuid);
                            return;
                          }
                          try {
                            validateAssignParent(
                              dragged,
                              task._uuid,
                              projectTasks
                            );
                            setDragMoveError(null);
                            setDragConfirm({ task: dragged, parent: task });
                          } catch (err) {
                            setPickerError(
                              err instanceof Error
                                ? err.message
                                : "Invalid drop target."
                            );
                          }
                        }}
                        onContextMenu={(event) => {
                          if (!canEditTasks || !isInternalMode) return;
                          event.preventDefault();
                          setContextMenu({
                            task,
                            x: event.clientX,
                            y: event.clientY,
                          });
                        }}
                        className={`${ui.tableRowTransition} ${
                          isDropTarget
                            ? "bg-accent/15 ring-2 ring-inset ring-accent/40"
                            : panelSelected
                            ? ui.tableRowSelected
                            : bulkSelected
                            ? "cursor-pointer border-b border-slate-200 bg-accent/5 last:border-b-0 hover:bg-accent/10"
                            : isOwnerHovered
                                ? "cursor-pointer border-b border-slate-200 bg-yellow-50 last:border-b-0 hover:bg-yellow-100"
                                : rowHighlight
                                  ? `cursor-pointer border-b border-slate-200 last:border-b-0 ${rowHighlight}`
                                  : isSubtaskRow
                                    ? "cursor-pointer border-b border-slate-200/80 bg-slate-50/40 last:border-b-0 hover:bg-slate-100/80"
                                    : ui.tableRow
                        }`}
                      >
                        <td
                          className={`${ui.tableCell} !py-0.5 w-10 align-top pl-3 pr-2 print:hidden`}
                          onClick={(event) => event.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={bulkSelected}
                            onChange={() => toggleSelect(task._uuid)}
                            aria-label={`Select task ${taskDisplayId(task, projectTasks)}`}
                            className="rounded border-border text-accent focus:ring-accent/20"
                          />
                        </td>
                        {tableColumns.map((col, columnIndex) => {
                          const cellAddress = {
                            taskUuid: task._uuid,
                            columnId: col.id,
                          };
                          const cellSelected = isCellSelected(
                            task._uuid,
                            col.id
                          );

                          return (
                          <td
                            key={col.id}
                            data-cell-task={task._uuid}
                            data-cell-column={col.id}
                            onClick={(event) =>
                              handleCellClick(cellAddress, task, event)
                            }
                            onDoubleClick={(event) =>
                              handleCellDoubleClick(cellAddress, task, event)
                            }
                            style={{
                              width: `${getColumnWidth(col.id)}px`,
                              maxWidth: `${getColumnWidth(col.id)}px`,
                            }}
                            className={`${ui.tableCell} !py-0.5 ${tableCellAlignClass(col)} ${tableColumnPaddingClass(
                              col,
                              columnIndex,
                              tableColumns.length
                            )} ${isClampedTableColumn(col) ? ui.tableCellClamped : ""} ${
                              col.wrapTextCell ? "whitespace-normal break-words" : ""
                            } ${col.cellClass ?? ""} ${
                              cellSelected
                                ? "ring-2 ring-inset ring-accent/45 bg-accent/8"
                                : ""
                            }`}
                          >
                            {isCenterAlignedTableColumn(col) ? (
                              <div className="flex w-full justify-center">
                                {renderTableCell(task, col)}
                              </div>
                            ) : (
                              renderTableCell(task, col)
                            )}
                          </td>
                          );
                        })}
                      </tr>
                    );
                  })
                )}
                {canCreateTasks && !loading ? (
                  <TableQuickAddRow
                    colSpan={tableColumns.length + 1}
                    disabled={!canCreateTasks}
                    onQuickAdd={handleTableQuickAdd}
                  />
                ) : null}
              </tbody>
            </table>
          </div>
            </div>
          )}
        </section>

        <div
          ref={setFullscreenOverlayElement}
          className={
            isFullscreen
              ? "task-fullscreen-overlay-root pointer-events-none fixed inset-0 z-[800] [&>*]:pointer-events-auto"
              : "hidden"
          }
          aria-hidden={!isFullscreen}
        />

        {panelTask !== undefined ? (
          <TaskPanel
            task={panelTask}
            allTasks={projectTasks}
            areas={areas}
            onAreasChange={setAreas}
            mode={mode}
            users={users}
            onClose={closePanel}
            onUpdated={handlePanelUpdated}
            onCreated={handlePanelCreated}
            onDeleted={handlePanelDeleted}
            onNumberChanged={handlePanelNumberChanged}
            onOpenSubtask={handleOpenSubtask}
            onCreateSubtask={handleCreateSubtask}
            onPromoteSubtask={handlePromoteSubtask}
            onMoveToSubtask={handleMoveToSubtask}
            onToggleSubtaskComplete={handleToggleSubtaskComplete}
            onManageLinks={openLinkModal}
            projectId={selectedProjectId}
            isProjectShared={isProjectShared}
            showClientFields={showClientColumns}
            onShowClientFieldsChange={(next) => {
              setShowClientColumns(next);
              persistShowClientColumns(next);
              persistShowClientPanelFields(next);
            }}
            onCommentsChanged={() => void refreshWaitingTaskIds()}
            readOnly={projectReadOnly}
            fullscreenLayout={isFullscreen}
            boardLabels={projectLabels}
            onToggleLabel={
              canEditTasks ? handleToggleTaskLabel : undefined
            }
            dependencies={projectDependencies}
            onAddDependency={
              canEditTasks && isInternalMode ? handleAddDependency : undefined
            }
            onRemoveDependency={
              canEditTasks && isInternalMode
                ? handleRemoveDependency
                : undefined
            }
          />
        ) : null}
        </div>
          </>
        ) : null}
        </div>

        {selectedProject ? (
          <div
            className={`${
              focusMode ? "hidden" : ""
            } ${projectDetailsBelowTableClasses(useTableViewportLayout)}`.trim()}
          >
            <ProjectDetailsPanel
              project={selectedProject}
              stats={projectStats}
              loading={loading}
              mode={mode}
              canEditProjectLinks={showInternalAdmin && !projectReadOnly}
              onManageProjectLinks={() => setProjectLinksModalOpen(true)}
              workflowBanner={
                showInternalAdmin && !projectReadOnly ? (
                  <ProjectWorkflowBanner
                    project={selectedProject}
                    shareLoading={shareProjectLoading}
                    onShareProject={() => void handleShareProject()}
                  />
                ) : undefined
              }
            />
          </div>
        ) : null}
      </AppShell>

      <TaskRowContextMenu
        menu={contextMenu}
        allTasks={projectTasks}
        canEdit={canEditTasks && isInternalMode}
        onClose={() => setContextMenu(null)}
        onOpenTask={openPanel}
        onCreateSubtask={(task) => {
          void handleCreateSubtask(task).catch((err) => {
            setTaskActionError(
              err instanceof Error ? err.message : "Failed to add subtask."
            );
          });
        }}
        onConvertToSubtask={(task) => openParentPicker("convert", task)}
        onPromoteToMain={(task) => void handlePromoteSubtask(task)}
        onMoveToParent={(task) => openParentPicker("reparent", task)}
      />

      <ParentTaskPickerModal
        open={pickerOpen}
        mode={pickerMode}
        task={pickerTask}
        tasks={pickerTasks}
        candidates={pickerCandidates}
        currentParentId={pickerTask?.parent_task_id}
        allTasks={projectTasks}
        loading={pickerLoading}
        error={pickerError}
        onConfirm={(parentId) => void handleConfirmParentPicker(parentId)}
        onClose={() => {
          if (!pickerLoading) setPickerOpen(false);
        }}
      />

      <ConfirmDialog
        open={dragConfirm != null}
        title="Move task under parent?"
        description={
          dragConfirm
            ? `Attach ${taskHierarchyLabel(dragConfirm.task, projectTasks)} under ${taskHierarchyLabel(dragConfirm.parent, projectTasks)}?`
            : ""
        }
        confirmLabel="Move task"
        error={dragMoveError}
        onConfirm={() => void handleDragDropConfirm()}
        onCancel={() => {
          setDragMoveError(null);
          setDragConfirm(null);
        }}
      />

      <ConfirmDialog
        open={bulkDeleteConfirmOpen}
        title="Delete selected tasks?"
        description={`Delete ${selectedIds.size} selected task${selectedIds.size === 1 ? "" : "s"}? You can undo for a few seconds afterward.`}
        confirmLabel="Delete"
        variant="danger"
        loading={bulkApplying}
        onConfirm={() => confirmBulkDelete()}
        onCancel={() => {
          if (!bulkApplying) setBulkDeleteConfirmOpen(false);
        }}
      />

      <ConfirmDialog
        open={renumberConfirmOpen}
        title="Renumber tasks from 1?"
        description="Reset task IDs in this project to 1, 2, 3… in their current order. Existing numbers will change."
        confirmLabel="Renumber"
        loading={bulkApplying}
        onConfirm={() => void confirmRenumberProject()}
        onCancel={() => {
          if (!bulkApplying) setRenumberConfirmOpen(false);
        }}
      />

      <ActionUndoToast
        action={undoAction}
        undoing={undoing}
        onUndo={() => void handleWorkspaceUndo()}
        onDismiss={dismissUndo}
      />

      <CreateProjectWizard
        open={createProjectOpen}
        loading={createProjectLoading}
        error={createProjectError}
        onClose={() => {
          if (!createProjectLoading) setCreateProjectOpen(false);
        }}
        onCreated={(project) => {
          handleCreateFromWizard(project);
          void loadProjects().then(() => void loadTasks(project.id));
        }}
      />

      <ChatAssistant projectId={selectedProjectId} />
    </FullscreenOverlayProvider>
  );
}
