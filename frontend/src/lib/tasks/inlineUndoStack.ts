import type { Task } from "@/lib/tasks/types";

export const INLINE_UNDO_MAX_ENTRIES = 50;

export type InlineUndoEntry = {
  taskUuid: string;
  fieldName: keyof Task;
  previousValue: string;
  nextValue: string;
  label?: string;
};

export type InlineUndoStack = {
  past: InlineUndoEntry[];
  future: InlineUndoEntry[];
};

export function createInlineUndoStack(): InlineUndoStack {
  return { past: [], future: [] };
}

export function pushInlineUndo(
  stack: InlineUndoStack,
  entry: InlineUndoEntry
): InlineUndoStack {
  if (entry.previousValue === entry.nextValue) {
    return stack;
  }

  const nextPast =
    stack.past.length >= INLINE_UNDO_MAX_ENTRIES
      ? [...stack.past.slice(stack.past.length - INLINE_UNDO_MAX_ENTRIES + 1), entry]
      : [...stack.past, entry];

  return {
    past: nextPast,
    future: [],
  };
}

export function popInlineUndo(stack: InlineUndoStack): {
  entry: InlineUndoEntry | null;
  stack: InlineUndoStack;
} {
  if (stack.past.length === 0) {
    return { entry: null, stack };
  }
  const entry = stack.past[stack.past.length - 1];
  return {
    entry,
    stack: {
      past: stack.past.slice(0, -1),
      future: [entry, ...stack.future],
    },
  };
}

export function popInlineRedo(stack: InlineUndoStack): {
  entry: InlineUndoEntry | null;
  stack: InlineUndoStack;
} {
  if (stack.future.length === 0) {
    return { entry: null, stack };
  }
  const [entry, ...restFuture] = stack.future;
  return {
    entry,
    stack: {
      past: [...stack.past, entry],
      future: restFuture,
    },
  };
}
