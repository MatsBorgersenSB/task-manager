import { panelDraftEquals, type TaskPanelDraft } from "@/lib/tasks/taskPanel";

export const DRAFT_HISTORY_MAX_PAST = 100;
export const TEXT_COALESCE_WINDOW_MS = 700;

export type DraftChangeKind = "text" | "discrete";
export type TextEditDirection = "insert" | "delete" | "other";

export type DraftEditMeta = {
  fieldKey: string;
  kind: DraftChangeKind;
  textDelta?: number;
  textDirection?: TextEditDirection;
  timestamp?: number;
};

type LastEditInfo = {
  fieldKey: string;
  kind: DraftChangeKind;
  textDirection?: TextEditDirection;
  timestamp: number;
};

export type TaskDraftHistoryState = {
  past: TaskPanelDraft[];
  present: TaskPanelDraft;
  future: TaskPanelDraft[];
  lastEdit: LastEditInfo | null;
};

export function createDraftHistory(
  initial: TaskPanelDraft
): TaskDraftHistoryState {
  return {
    past: [],
    present: initial,
    future: [],
    lastEdit: null,
  };
}

export function resetDraftHistory(
  initial: TaskPanelDraft
): TaskDraftHistoryState {
  return createDraftHistory(initial);
}

export function canUndoDraft(state: TaskDraftHistoryState): boolean {
  return state.past.length > 0;
}

export function canRedoDraft(state: TaskDraftHistoryState): boolean {
  return state.future.length > 0;
}

export function computeTextEditMeta(
  fieldKey: string,
  previousText: string,
  nextText: string,
  timestamp?: number
): DraftEditMeta {
  const delta = nextText.length - previousText.length;
  const textDirection: TextEditDirection =
    delta > 0 ? "insert" : delta < 0 ? "delete" : "other";
  return {
    fieldKey,
    kind: "text",
    textDelta: delta,
    textDirection,
    timestamp,
  };
}

function shouldCoalesceTextEdit(
  state: TaskDraftHistoryState,
  meta: DraftEditMeta,
  now: number
): boolean {
  if (meta.kind !== "text") return false;
  if (!state.lastEdit || state.lastEdit.kind !== "text") return false;
  if (state.past.length === 0) return false;
  if (state.lastEdit.fieldKey !== meta.fieldKey) return false;
  if (now - state.lastEdit.timestamp > TEXT_COALESCE_WINDOW_MS) return false;
  if (Math.abs(meta.textDelta ?? 0) > 1) return false;
  if (
    meta.textDirection === "other" ||
    state.lastEdit.textDirection !== meta.textDirection
  ) {
    return false;
  }
  return true;
}

export function recordDraftChange(
  state: TaskDraftHistoryState,
  next: TaskPanelDraft,
  meta: DraftEditMeta
): TaskDraftHistoryState {
  if (panelDraftEquals(state.present, next)) {
    return state;
  }

  const now = meta.timestamp ?? Date.now();
  const nextLastEdit: LastEditInfo = {
    fieldKey: meta.fieldKey,
    kind: meta.kind,
    textDirection: meta.textDirection,
    timestamp: now,
  };

  if (shouldCoalesceTextEdit(state, meta, now)) {
    return {
      past: state.past,
      present: next,
      future: [],
      lastEdit: nextLastEdit,
    };
  }

  const nextPast =
    state.past.length >= DRAFT_HISTORY_MAX_PAST
      ? [...state.past.slice(state.past.length - DRAFT_HISTORY_MAX_PAST + 1), state.present]
      : [...state.past, state.present];

  return {
    past: nextPast,
    present: next,
    future: [],
    lastEdit: nextLastEdit,
  };
}

export function undoDraftChange(
  state: TaskDraftHistoryState
): TaskDraftHistoryState {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future],
    lastEdit: null,
  };
}

export function redoDraftChange(
  state: TaskDraftHistoryState
): TaskDraftHistoryState {
  if (state.future.length === 0) return state;
  const [next, ...restFuture] = state.future;
  return {
    past: [...state.past, state.present],
    present: next,
    future: restFuture,
    lastEdit: null,
  };
}

/**
 * Updates `present` (e.g. after saving or clean server sync) while keeping
 * existing undo checkpoints intact so the user can still undo mistakes after saving.
 */
export function syncDraftHistoryPresent(
  state: TaskDraftHistoryState,
  next: TaskPanelDraft
): TaskDraftHistoryState {
  return {
    ...state,
    present: next,
    lastEdit: null,
  };
}

export type PanelKeyboardCommand = "undo" | "redo" | "save";

export function resolveKeyboardCommand(event: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): PanelKeyboardCommand | null {
  if (event.altKey) return null;
  const mod = event.ctrlKey || event.metaKey;
  if (!mod) return null;

  const key = event.key.toLowerCase();
  if (key === "z") {
    return event.shiftKey ? "redo" : "undo";
  }
  if (key === "y" && !event.shiftKey) {
    return "redo";
  }
  if (key === "s" && !event.shiftKey) {
    return "save";
  }
  return null;
}
