import assert from "node:assert/strict";
import test from "node:test";
import { emptyPanelDraft, setPanelDraftField } from "../taskPanel";
import {
  DRAFT_HISTORY_MAX_PAST,
  TEXT_COALESCE_WINDOW_MS,
  canRedoDraft,
  canUndoDraft,
  computeTextEditMeta,
  createDraftHistory,
  recordDraftChange,
  redoDraftChange,
  resetDraftHistory,
  resolveKeyboardCommand,
  syncDraftHistoryPresent,
  undoDraftChange,
} from "../draftHistory";

test("createDraftHistory initializes with empty past/future and cannot undo or redo", () => {
  const initial = emptyPanelDraft();
  const state = createDraftHistory(initial);

  assert.equal(canUndoDraft(state), false);
  assert.equal(canRedoDraft(state), false);
  assert.deepEqual(state.present, initial);
});

test("discrete field changes push individual undo checkpoints and support undo/redo", () => {
  const d0 = emptyPanelDraft();
  const d1 = setPanelDraftField(d0, "SB Status", "In planning");
  const d2 = setPanelDraftField(d1, "SB Priority", "Critical");

  let state = createDraftHistory(d0);
  state = recordDraftChange(state, d1, {
    fieldKey: "SB Status",
    kind: "discrete",
    timestamp: 1000,
  });
  state = recordDraftChange(state, d2, {
    fieldKey: "SB Priority",
    kind: "discrete",
    timestamp: 1100,
  });

  assert.equal(state.past.length, 2);
  assert.equal(canUndoDraft(state), true);
  assert.equal(canRedoDraft(state), false);

  state = undoDraftChange(state);
  assert.equal(state.present.sbPriority, "");
  assert.equal(state.present.sbStatus, "In planning");
  assert.equal(canRedoDraft(state), true);

  state = undoDraftChange(state);
  assert.equal(state.present.sbStatus, "");
  assert.equal(canUndoDraft(state), false);

  state = redoDraftChange(state);
  assert.equal(state.present.sbStatus, "In planning");

  state = redoDraftChange(state);
  assert.equal(state.present.sbPriority, "Critical");
  assert.equal(canRedoDraft(state), false);
});

test("continuous single-character typing in the same field within coalesce window groups into one undo step", () => {
  const d0 = setPanelDraftField(emptyPanelDraft(), "Issue", "Pump");
  const d1 = setPanelDraftField(d0, "Issue", "Pump ");
  const d2 = setPanelDraftField(d1, "Issue", "Pump f");
  const d3 = setPanelDraftField(d2, "Issue", "Pump fi");
  const d4 = setPanelDraftField(d3, "Issue", "Pump fix");

  let state = createDraftHistory(d0);
  state = recordDraftChange(
    state,
    d1,
    computeTextEditMeta("Issue", d0.title, d1.title, 1000)
  );
  state = recordDraftChange(
    state,
    d2,
    computeTextEditMeta("Issue", d1.title, d2.title, 1100)
  );
  state = recordDraftChange(
    state,
    d3,
    computeTextEditMeta("Issue", d2.title, d3.title, 1200)
  );
  state = recordDraftChange(
    state,
    d4,
    computeTextEditMeta("Issue", d3.title, d4.title, 1300)
  );

  assert.equal(state.past.length, 1);
  assert.equal(state.present.title, "Pump fix");

  state = undoDraftChange(state);
  assert.equal(state.present.title, "Pump");
});

test("typing after a pause or switching fields or bulk-deleting creates separate undo checkpoints", () => {
  const d0 = setPanelDraftField(emptyPanelDraft(), "Issue", "Initial title");
  const d1 = setPanelDraftField(d0, "Issue", "Initial title!");
  // Pause longer than coalesce window
  const d2 = setPanelDraftField(d1, "Issue", "Initial title!!");
  // Bulk delete (e.g., Ctrl+A -> Backspace)
  const d3 = setPanelDraftField(d2, "Issue", "");

  let state = createDraftHistory(d0);
  state = recordDraftChange(
    state,
    d1,
    computeTextEditMeta("Issue", d0.title, d1.title, 1000)
  );
  state = recordDraftChange(
    state,
    d2,
    computeTextEditMeta(
      "Issue",
      d1.title,
      d2.title,
      1000 + TEXT_COALESCE_WINDOW_MS + 50
    )
  );
  state = recordDraftChange(
    state,
    d3,
    computeTextEditMeta(
      "Issue",
      d2.title,
      d3.title,
      1000 + TEXT_COALESCE_WINDOW_MS + 100
    )
  );

  assert.equal(state.past.length, 3);
  assert.equal(state.present.title, "");

  // Undo restores bulk-deleted text immediately
  state = undoDraftChange(state);
  assert.equal(state.present.title, "Initial title!!");

  state = undoDraftChange(state);
  assert.equal(state.present.title, "Initial title!");

  state = undoDraftChange(state);
  assert.equal(state.present.title, "Initial title");
});

test("switching from inserting to deleting within the same field creates a new checkpoint", () => {
  const d0 = setPanelDraftField(emptyPanelDraft(), "Issue", "AB");
  const d1 = setPanelDraftField(d0, "Issue", "ABC");
  const d2 = setPanelDraftField(d1, "Issue", "AB");

  let state = createDraftHistory(d0);
  state = recordDraftChange(
    state,
    d1,
    computeTextEditMeta("Issue", d0.title, d1.title, 1000)
  );
  state = recordDraftChange(
    state,
    d2,
    computeTextEditMeta("Issue", d1.title, d2.title, 1050)
  );

  assert.equal(state.past.length, 2);
  state = undoDraftChange(state);
  assert.equal(state.present.title, "ABC");
});

test("recording a new edit after undo clears future redo history", () => {
  const d0 = emptyPanelDraft();
  const d1 = setPanelDraftField(d0, "SB Status", "In planning");
  const d2 = setPanelDraftField(d0, "SB Status", "On Hold");

  let state = createDraftHistory(d0);
  state = recordDraftChange(state, d1, {
    fieldKey: "SB Status",
    kind: "discrete",
    timestamp: 1000,
  });
  state = undoDraftChange(state);
  assert.equal(canRedoDraft(state), true);

  state = recordDraftChange(state, d2, {
    fieldKey: "SB Status",
    kind: "discrete",
    timestamp: 1100,
  });
  assert.equal(canRedoDraft(state), false);
  assert.equal(state.present.sbStatus, "On Hold");
});

test("recording an identical draft is a no-op", () => {
  const d0 = emptyPanelDraft();
  const state = createDraftHistory(d0);
  const next = recordDraftChange(
    state,
    { ...d0 },
    { fieldKey: "Issue", kind: "discrete", timestamp: 1000 }
  );
  assert.equal(next, state);
  assert.equal(canUndoDraft(next), false);
});

test("syncDraftHistoryPresent preserves undo history after save so users can still Ctrl+Z", () => {
  const d0 = setPanelDraftField(emptyPanelDraft(), "Issue", "Before");
  const d1 = setPanelDraftField(d0, "Issue", "After");
  const normalizedFromServer = setPanelDraftField(d1, "Issue", "After");

  let state = createDraftHistory(d0);
  state = recordDraftChange(state, d1, {
    fieldKey: "Issue",
    kind: "discrete",
    timestamp: 1000,
  });

  state = syncDraftHistoryPresent(state, normalizedFromServer);
  assert.equal(canUndoDraft(state), true);
  assert.equal(state.present.title, "After");

  state = undoDraftChange(state);
  assert.equal(state.present.title, "Before");
});

test("resetDraftHistory clears past and future when switching tasks", () => {
  const d0 = setPanelDraftField(emptyPanelDraft(), "Issue", "Task A");
  const d1 = setPanelDraftField(d0, "Issue", "Task A edited");
  const taskB = setPanelDraftField(emptyPanelDraft(), "Issue", "Task B");

  let state = createDraftHistory(d0);
  state = recordDraftChange(state, d1, {
    fieldKey: "Issue",
    kind: "discrete",
    timestamp: 1000,
  });
  assert.equal(canUndoDraft(state), true);

  state = resetDraftHistory(taskB);
  assert.equal(canUndoDraft(state), false);
  assert.equal(canRedoDraft(state), false);
  assert.equal(state.present.title, "Task B");
});

test("history caps past entries at DRAFT_HISTORY_MAX_PAST", () => {
  let state = createDraftHistory(emptyPanelDraft());
  for (let i = 1; i <= DRAFT_HISTORY_MAX_PAST + 25; i++) {
    const next = setPanelDraftField(state.present, "Issue", `Step ${i}`);
    state = recordDraftChange(state, next, {
      fieldKey: "Issue",
      kind: "discrete",
      timestamp: i * 1000,
    });
  }
  assert.equal(state.past.length, DRAFT_HISTORY_MAX_PAST);
  assert.equal(state.present.title, `Step ${DRAFT_HISTORY_MAX_PAST + 25}`);
});

test("resolveKeyboardCommand recognizes Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl/Cmd+Y, and Ctrl/Cmd+S", () => {
  assert.equal(
    resolveKeyboardCommand({
      key: "z",
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      altKey: false,
    }),
    "undo"
  );
  assert.equal(
    resolveKeyboardCommand({
      key: "Z",
      ctrlKey: false,
      metaKey: true,
      shiftKey: false,
      altKey: false,
    }),
    "undo"
  );
  assert.equal(
    resolveKeyboardCommand({
      key: "Z",
      ctrlKey: true,
      metaKey: false,
      shiftKey: true,
      altKey: false,
    }),
    "redo"
  );
  assert.equal(
    resolveKeyboardCommand({
      key: "y",
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      altKey: false,
    }),
    "redo"
  );
  assert.equal(
    resolveKeyboardCommand({
      key: "s",
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      altKey: false,
    }),
    "save"
  );
  assert.equal(
    resolveKeyboardCommand({
      key: "z",
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
    }),
    null
  );
  assert.equal(
    resolveKeyboardCommand({
      key: "z",
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      altKey: true,
    }),
    null
  );
});
