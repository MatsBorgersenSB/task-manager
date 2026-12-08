import assert from "node:assert/strict";
import test from "node:test";
import {
  INLINE_UNDO_MAX_ENTRIES,
  createInlineUndoStack,
  popInlineRedo,
  popInlineUndo,
  pushInlineUndo,
} from "../inlineUndoStack";

test("inlineUndoStack pushes, pops undo, and pops redo in LIFO order", () => {
  let stack = createInlineUndoStack();
  stack = pushInlineUndo(stack, {
    taskUuid: "t-1",
    fieldName: "SB Status",
    previousValue: "Not started",
    nextValue: "In execution",
  });
  stack = pushInlineUndo(stack, {
    taskUuid: "t-1",
    fieldName: "Priority",
    previousValue: "Medium",
    nextValue: "High",
  });

  const firstUndo = popInlineUndo(stack);
  assert.equal(firstUndo.entry?.fieldName, "Priority");
  assert.equal(firstUndo.entry?.previousValue, "Medium");
  stack = firstUndo.stack;

  const secondUndo = popInlineUndo(stack);
  assert.equal(secondUndo.entry?.fieldName, "SB Status");
  assert.equal(secondUndo.entry?.previousValue, "Not started");
  stack = secondUndo.stack;

  assert.equal(popInlineUndo(stack).entry, null);

  const firstRedo = popInlineRedo(stack);
  assert.equal(firstRedo.entry?.fieldName, "SB Status");
  assert.equal(firstRedo.entry?.nextValue, "In execution");
  stack = firstRedo.stack;

  // Pushing a new edit clears remaining redo entries
  stack = pushInlineUndo(stack, {
    taskUuid: "t-2",
    fieldName: "Issue",
    previousValue: "Old",
    nextValue: "New",
  });
  assert.equal(popInlineRedo(stack).entry, null);
});

test("inlineUndoStack ignores no-op edits and enforces max size", () => {
  let stack = createInlineUndoStack();
  stack = pushInlineUndo(stack, {
    taskUuid: "t-1",
    fieldName: "Issue",
    previousValue: "Same",
    nextValue: "Same",
  });
  assert.equal(stack.past.length, 0);

  for (let i = 0; i < INLINE_UNDO_MAX_ENTRIES + 10; i++) {
    stack = pushInlineUndo(stack, {
      taskUuid: "t-1",
      fieldName: "Issue",
      previousValue: `v${i}`,
      nextValue: `v${i + 1}`,
    });
  }
  assert.equal(stack.past.length, INLINE_UNDO_MAX_ENTRIES);
});
