import assert from "node:assert/strict";
import test from "node:test";
import {
  clearMissingSchemaCache,
  clearSelectFallbackCache,
  isSchemaFeatureMarkedMissing,
  markSchemaFeatureMissing,
  selectWithColumnFallback,
} from "../schemaFallback";
import { CLIENT_TASK_SELECT_COLUMN_SETS } from "../../tasks/db-mapper";
import { COMMENT_SELECT_COLUMN_SETS } from "../../tasks/comments";
import {
  resolveParticipationWithFallback,
  updateLastReadWithFallback,
} from "../../chat/unread";

test("selectWithColumnFallback caches the working column set so repeated calls do not re-trigger missing-column SQL errors", async () => {
  clearSelectFallbackCache();
  const columnSets = [
    "id, actor_user_id, event_type",
    "id, title",
  ] as const;

  const queriesRun: string[] = [];
  const run = async (columns: string) => {
    queriesRun.push(columns);
    if (columns.includes("actor_user_id")) {
      return {
        data: null,
        error: {
          code: "42703",
          message: "column user_notifications.actor_user_id does not exist",
        },
      };
    }
    return { data: [{ id: "n1", title: "Hello" }], error: null };
  };

  const first = await selectWithColumnFallback(columnSets, run);
  assert.equal(first.columnsUsed, "id, title");
  assert.deepEqual(queriesRun, ["id, actor_user_id, event_type", "id, title"]);

  // Second call with the same columnSets must go straight to the cached working set.
  const second = await selectWithColumnFallback(columnSets, run);
  assert.equal(second.columnsUsed, "id, title");
  assert.deepEqual(queriesRun, [
    "id, actor_user_id, event_type",
    "id, title",
    "id, title",
  ]);
});

test("missingSchemaCache tracks missing schema features until cleared", () => {
  clearMissingSchemaCache();
  assert.equal(isSchemaFeatureMarkedMissing("board_meta_tables"), false);

  markSchemaFeatureMissing("board_meta_tables");
  assert.equal(isSchemaFeatureMarkedMissing("board_meta_tables"), true);

  clearMissingSchemaCache();
  assert.equal(isSchemaFeatureMarkedMissing("board_meta_tables"), false);
});

test("CLIENT_TASK_SELECT_COLUMN_SETS includes a board-free fallback preserving visibility_scope and omitting all SB-internal fields", async () => {
  clearSelectFallbackCache();

  const forbiddenClientColumns = [
    "sb_status",
    "sb_priority",
    "sb_owner",
    "sb_note",
    "response_sb",
    "risk",
    "risk_comment",
    "priority",
    "registration_date",
    "template_notes",
    "execution_rank",
  ];

  for (const columnSet of CLIENT_TASK_SELECT_COLUMN_SETS) {
    const tokens = columnSet.split(",").map((s) => s.trim());
    for (const forbidden of forbiddenClientColumns) {
      assert.equal(
        tokens.includes(forbidden),
        false,
        `Client task select must never request SB-only column "${forbidden}"`
      );
    }
  }

  const { columnsUsed } = await selectWithColumnFallback(
    CLIENT_TASK_SELECT_COLUMN_SETS,
    async (columns) => {
      if (columns.includes("bucket_id") || columns.includes("board_label_ids")) {
        return {
          data: null,
          error: {
            code: "42703",
            message: "column tasks.bucket_id does not exist",
          },
        };
      }
      return { data: [], error: null };
    }
  );

  assert.equal(columnsUsed.includes("bucket_id"), false);
  assert.equal(columnsUsed.includes("board_label_ids"), false);
  assert.equal(columnsUsed.includes("visibility_scope"), true);
  assert.equal(columnsUsed.includes("parent_task_id"), true);
  assert.equal(columnsUsed.includes("acknowledged_at"), true);
});

test("COMMENT_SELECT_COLUMN_SETS falls back cleanly when both comments.updated_at and profiles.display_name are missing", async () => {
  clearSelectFallbackCache();

  const { columnsUsed } = await selectWithColumnFallback(
    COMMENT_SELECT_COLUMN_SETS,
    async (columns) => {
      if (columns.includes("display_name")) {
        return {
          data: null,
          error: {
            code: "42703",
            message: "column profiles_1.display_name does not exist",
          },
        };
      }
      if (columns.includes("updated_at")) {
        return {
          data: null,
          error: {
            code: "42703",
            message: "column comments.updated_at does not exist",
          },
        };
      }
      return { data: [], error: null };
    }
  );

  assert.equal(columnsUsed.includes("display_name"), false);
  assert.equal(columnsUsed.includes("updated_at"), false);
  assert.equal(columnsUsed.includes("profiles:user_id (email)"), true);
});

test("chat unread helpers skip failing last_read_at queries after first missing-column error", async () => {
  clearMissingSchemaCache();

  let withLastReadAttempts = 0;
  let updateDbAttempts = 0;

  await resolveParticipationWithFallback({
    queryWithLastRead: async () => {
      withLastReadAttempts += 1;
      return {
        data: null,
        error: {
          code: "42703",
          message: "column conversation_participants.last_read_at does not exist",
        },
      };
    },
    queryWithoutLastRead: async () => ({
      data: { conversation_id: "conv-1" },
      error: null,
    }),
    getFallbackLastReadAt: () => "2026-11-27T08:00:00.000Z",
  });

  // Second call should not hit queryWithLastRead again.
  const second = await resolveParticipationWithFallback({
    queryWithLastRead: async () => {
      withLastReadAttempts += 1;
      return { data: null, error: null };
    },
    queryWithoutLastRead: async () => ({
      data: { conversation_id: "conv-1" },
      error: null,
    }),
    getFallbackLastReadAt: () => "2026-11-27T08:00:00.000Z",
  });

  await updateLastReadWithFallback({
    conversationId: "conv-1",
    readAt: "2026-11-27T09:00:00.000Z",
    updateDb: async () => {
      updateDbAttempts += 1;
      return { error: null };
    },
    saveFallbackLastReadAt: () => {},
  });

  assert.equal(withLastReadAttempts, 1);
  assert.equal(updateDbAttempts, 0);
  assert.deepEqual(second, {
    conversation_id: "conv-1",
    last_read_at: "2026-11-27T08:00:00.000Z",
  });

  clearMissingSchemaCache();
});
