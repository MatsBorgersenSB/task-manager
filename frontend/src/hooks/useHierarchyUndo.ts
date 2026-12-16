"use client";

/**
 * Backward-compatible re-export. New code should import from useActionUndo.
 */
export {
  useActionUndo as useHierarchyUndo,
  useActionUndo,
  type ActionUndoAction,
  type ActionUndoAction as HierarchyUndoAction,
} from "@/hooks/useActionUndo";
