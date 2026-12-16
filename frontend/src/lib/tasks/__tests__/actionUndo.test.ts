import assert from "node:assert/strict";
import test from "node:test";
import {
  deleteUndoMessage,
  deleteUndoTitle,
  ganttScheduleUndoMessage,
  ganttScheduleUndoTitle,
  shouldFlushCommitOnReplace,
  shouldOfferGanttScheduleUndo,
} from "../actionUndo";

test("deleteUndoTitle is singular or plural", () => {
  assert.equal(deleteUndoTitle(1), "Task deleted");
  assert.equal(deleteUndoTitle(3), "3 tasks deleted");
});

test("deleteUndoMessage summarizes one or many tasks", () => {
  assert.equal(
    deleteUndoMessage([{ id: 12, Issue: "Kickoff deck" }]),
    "12 · Kickoff deck"
  );
  assert.equal(
    deleteUndoMessage([
      { id: 1, Issue: "A" },
      { id: 2, Issue: "B" },
    ]),
    "2 tasks removed from this project"
  );
});

test("shouldFlushCommitOnReplace only when previous action had a commit", () => {
  assert.equal(shouldFlushCommitOnReplace(false), false);
  assert.equal(shouldFlushCommitOnReplace(true), true);
});

test("Gantt schedule changes offer undo with a clear toast message", () => {
  assert.equal(ganttScheduleUndoTitle(), "Schedule updated");
  assert.equal(
    ganttScheduleUndoMessage({ id: 7, Issue: "PLC" }),
    "7 · PLC"
  );
  assert.equal(
    ganttScheduleUndoMessage({ id: 3, Issue: "  " }),
    "3 · Untitled task"
  );
});

test("noop Gantt drags do not offer undo; real From/To moves do", () => {
  assert.equal(
    shouldOfferGanttScheduleUndo(
      "2026-01-05",
      "2026-01-20",
      "2026-01-05",
      "2026-01-20"
    ),
    false
  );
  assert.equal(
    shouldOfferGanttScheduleUndo(
      "2026-01-05",
      "2026-01-20",
      "2026-01-10",
      "2026-01-25"
    ),
    true
  );
  assert.equal(
    shouldOfferGanttScheduleUndo(
      "2026-01-05",
      "2026-01-20",
      "2026-01-05",
      "2026-01-25"
    ),
    true
  );
});
