import assert from "node:assert/strict";
import test from "node:test";
import {
  HIERARCHY_ACTION_LABELS,
  buildTaskHierarchyHeaderActions,
} from "../hierarchyControls";

test("subtask shows a visible Make main task action when editable", () => {
  const actions = buildTaskHierarchyHeaderActions({
    canEdit: true,
    isSubtask: true,
    canMoveUnder: true,
    canPromote: true,
  });

  assert.deepEqual(actions, [
    {
      id: "make_main",
      label: HIERARCHY_ACTION_LABELS.makeMain,
      shortcut: "P",
    },
  ]);
});

test("main task shows a visible Move under action when editable and allowed", () => {
  const actions = buildTaskHierarchyHeaderActions({
    canEdit: true,
    isSubtask: false,
    canMoveUnder: true,
    canPromote: false,
  });

  assert.deepEqual(actions, [
    {
      id: "move_under",
      label: HIERARCHY_ACTION_LABELS.moveUnder,
      shortcut: "M",
    },
  ]);
});

test("hierarchy header actions stay empty when the panel is read-only", () => {
  const actions = buildTaskHierarchyHeaderActions({
    canEdit: false,
    isSubtask: true,
    canMoveUnder: true,
    canPromote: true,
  });

  assert.deepEqual(actions, []);
});

test("promote is omitted when the promote handler is unavailable", () => {
  const actions = buildTaskHierarchyHeaderActions({
    canEdit: true,
    isSubtask: true,
    canMoveUnder: true,
    canPromote: false,
  });

  assert.deepEqual(actions, []);
});

test("move under is omitted when no parent candidates exist", () => {
  const actions = buildTaskHierarchyHeaderActions({
    canEdit: true,
    isSubtask: false,
    canMoveUnder: false,
    canPromote: false,
  });

  assert.deepEqual(actions, []);
});
