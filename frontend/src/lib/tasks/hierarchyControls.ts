/**
 * Visible hierarchy controls for task panel headers.
 * Symmetric main↔subtask actions should be equally discoverable (Apple-bar UX).
 */

export const HIERARCHY_ACTION_LABELS = {
  moveUnder: "Move under…",
  makeMain: "Make main task",
  changeParent: "Change parent…",
} as const;

export type HierarchyHeaderActionId = "move_under" | "make_main";

export type HierarchyHeaderAction = {
  id: HierarchyHeaderActionId;
  label: string;
  shortcut: string;
};

export type HierarchyHeaderActionInput = {
  canEdit: boolean;
  isSubtask: boolean;
  /** True when move-under / reparent is allowed and a handler exists. */
  canMoveUnder: boolean;
  /** True when promote handler exists for a subtask. */
  canPromote: boolean;
};

/**
 * Primary header actions (not buried in menus).
 * Subtasks get Make main task; main tasks get Move under… when allowed.
 * Reparent stays a secondary menu action to keep one clear next step.
 */
export function buildTaskHierarchyHeaderActions(
  input: HierarchyHeaderActionInput
): HierarchyHeaderAction[] {
  if (!input.canEdit) return [];

  if (input.isSubtask) {
    if (!input.canPromote) return [];
    return [
      {
        id: "make_main",
        label: HIERARCHY_ACTION_LABELS.makeMain,
        shortcut: "P",
      },
    ];
  }

  if (!input.canMoveUnder) return [];
  return [
    {
      id: "move_under",
      label: HIERARCHY_ACTION_LABELS.moveUnder,
      shortcut: "M",
    },
  ];
}
