import assert from "node:assert/strict";
import test from "node:test";
import { recordAdminAuditLog } from "../audit";
import { setAuthUserDenied } from "../user-access";

test("recordAdminAuditLog calls write_audit_log RPC with expected parameters", async () => {
  const calls: Array<{ fn: string; params: Record<string, unknown> }> = [];
  const mockAdmin = {
    rpc: async (fn: string, params: Record<string, unknown>) => {
      calls.push({ fn, params });
      return { data: null, error: null };
    },
  };

  const result = await recordAdminAuditLog(mockAdmin as never, {
    action: "user_deleted",
    actorUserId: "admin-1",
    targetUserId: "target-2",
    metadata: { target_email: "gone@example.com", source: "admin_action" },
  });

  assert.equal(result.recorded, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].fn, "write_audit_log");
  assert.deepEqual(calls[0].params, {
    p_action: "user_deleted",
    p_actor_user_id: "admin-1",
    p_target_user_id: "target-2",
    p_metadata: { target_email: "gone@example.com", source: "admin_action" },
  });
});

test("recordAdminAuditLog degrades gracefully when write_audit_log RPC is missing", async () => {
  const mockAdmin = {
    rpc: async () => ({
      data: null,
      error: {
        code: "PGRST202",
        message: "Could not find the function public.write_audit_log in the schema cache",
      },
    }),
  };

  const result = await recordAdminAuditLog(mockAdmin as never, {
    action: "user_deleted",
    actorUserId: "admin-1",
    targetUserId: "target-2",
  });

  assert.equal(result.recorded, false);
  assert.equal(result.skipped, true);
});

test("setAuthUserDenied records audit log when actorUserId is provided", async () => {
  const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];
  const mockAdmin = {
    auth: {
      admin: {
        getUserById: async (userId: string) => ({
          data: {
            user: {
              id: userId,
              email: "member@example.com",
              app_metadata: {},
              banned_until: null,
            },
          },
          error: null,
        }),
        updateUserById: async (userId: string) => ({
          data: {
            user: {
              id: userId,
              email: "member@example.com",
              app_metadata: { access_denied: true },
              banned_until: "2126-01-01T00:00:00.000Z",
            },
          },
          error: null,
        }),
      },
    },
    rpc: async (fn: string, params: Record<string, unknown>) => {
      rpcCalls.push({ fn, params });
      return { data: null, error: null };
    },
  };

  const res = await setAuthUserDenied(mockAdmin as never, "target-9", true, {
    actorUserId: "admin-1",
  });

  assert.equal(res.success, true);
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].fn, "write_audit_log");
  assert.equal(rpcCalls[0].params.p_action, "user_access_denied");
  assert.equal(rpcCalls[0].params.p_actor_user_id, "admin-1");
  assert.equal(rpcCalls[0].params.p_target_user_id, "target-9");
});

test("B1: setAuthUserDenied revokes active integration_tokens when denying user access", async () => {
  const tokenRevocations: Array<{
    table: string;
    values: Record<string, unknown>;
    eqCalls: Array<[string, unknown]>;
    isCalls: Array<[string, unknown]>;
  }> = [];

  const mockAdmin = {
    auth: {
      admin: {
        getUserById: async (userId: string) => ({
          data: {
            user: {
              id: userId,
              email: "departed@standard.bio",
              app_metadata: {},
              banned_until: null,
            },
          },
          error: null,
        }),
        updateUserById: async (userId: string) => ({
          data: {
            user: {
              id: userId,
              email: "departed@standard.bio",
              app_metadata: { access_denied: true },
              banned_until: "2126-01-01T00:00:00.000Z",
            },
          },
          error: null,
        }),
      },
    },
    from: (table: string) => {
      const entry = {
        table,
        values: {} as Record<string, unknown>,
        eqCalls: [] as Array<[string, unknown]>,
        isCalls: [] as Array<[string, unknown]>,
      };
      const chain = {
        update: (values: Record<string, unknown>) => {
          entry.values = values;
          return chain;
        },
        eq: (col: string, val: unknown) => {
          entry.eqCalls.push([col, val]);
          return chain;
        },
        is: (col: string, val: unknown) => {
          entry.isCalls.push([col, val]);
          tokenRevocations.push(entry);
          return Promise.resolve({ data: null, error: null });
        },
      };
      return chain;
    },
    rpc: async () => ({ data: null, error: null }),
  };

  const res = await setAuthUserDenied(mockAdmin as never, "u-departed", true, {
    actorUserId: "admin-1",
  });

  assert.equal(res.success, true);
  assert.equal(tokenRevocations.length, 1);
  assert.equal(tokenRevocations[0].table, "integration_tokens");
  assert.equal(typeof tokenRevocations[0].values.revoked_at, "string");
  assert.deepEqual(tokenRevocations[0].eqCalls, [["user_id", "u-departed"]]);
  assert.deepEqual(tokenRevocations[0].isCalls, [["revoked_at", null]]);
});
