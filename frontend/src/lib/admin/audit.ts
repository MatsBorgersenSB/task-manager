import type { SupabaseClient } from "@supabase/supabase-js";

export type AdminAuditEntry = {
  action: string;
  actorUserId: string;
  targetUserId?: string | null;
  metadata?: Record<string, unknown>;
};

export type AdminAuditResult = {
  recorded: boolean;
  skipped?: boolean;
};

function isMissingAuditRpcError(
  error: { message?: string; code?: string } | null
): boolean {
  if (!error?.message) return false;
  const message = error.message.toLowerCase();
  return (
    error.code === "PGRST202" ||
    message.includes("could not find the function") ||
    (message.includes("schema cache") && message.includes("write_audit_log"))
  );
}

/**
 * Best-effort audit writer via `public.write_audit_log` (service-role client).
 * Never throws so an already-committed auth/admin mutation is not masked by schema lag.
 */
export async function recordAdminAuditLog(
  admin: SupabaseClient,
  entry: AdminAuditEntry
): Promise<AdminAuditResult> {
  try {
    const { error } = await admin.rpc("write_audit_log", {
      p_action: entry.action,
      p_actor_user_id: entry.actorUserId,
      p_target_user_id: entry.targetUserId ?? null,
      p_metadata: entry.metadata ?? {},
    });

    if (!error) {
      return { recorded: true };
    }

    if (isMissingAuditRpcError(error)) {
      return { recorded: false, skipped: true };
    }

    console.warn("[recordAdminAuditLog] write_audit_log failed:", error.message);
    return { recorded: false };
  } catch (err) {
    console.warn(
      "[recordAdminAuditLog] unexpected error:",
      err instanceof Error ? err.message : err
    );
    return { recorded: false };
  }
}
