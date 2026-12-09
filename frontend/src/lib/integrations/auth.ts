import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isUserAccessDenied } from "@/lib/admin/user-access";
import { isInternal, type UserRole } from "@/lib/roles";

export type IntegrationScope = "read" | "write";
export type IntegrationClientType = "claude_mcp" | "second_brain" | "api";

export type IntegrationPrincipal = {
  tokenId: string;
  userId: string;
  email: string;
  role: Extract<UserRole, "admin" | "internal">;
  clientType: IntegrationClientType;
  scopes: IntegrationScope[];
  allowedProjectIds: string[] | null;
};

export type IntegrationAuthResult =
  | { ok: true; principal: IntegrationPrincipal }
  | { ok: false; status: 401 | 403; error: string };

type TokenRow = {
  id: string;
  user_id: string;
  name: string;
  client_type: IntegrationClientType;
  token_hash: string;
  scopes: string[] | null;
  allowed_project_ids: string[] | null;
  expires_at: string | null;
  revoked_at: string | null;
};

type ProfileRow = {
  id: string;
  email: string | null;
  role: UserRole | string | null;
};

const TOKEN_PREFIX = "sbtm_";

export function hashIntegrationToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export function generateIntegrationToken(): {
  rawToken: string;
  tokenPrefix: string;
  tokenHash: string;
} {
  const random = randomBytes(32).toString("base64url");
  const rawToken = `${TOKEN_PREFIX}${random}`;
  return {
    rawToken,
    tokenPrefix: rawToken.slice(0, 12),
    tokenHash: hashIntegrationToken(rawToken),
  };
}

/**
 * Strictly extracts Bearer token from the Authorization header.
 * Never accepts tokens in URL query parameters.
 */
export function extractBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(\S+)\s*$/i);
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

export async function authenticateIntegrationToken(
  supabaseAdmin: SupabaseClient,
  rawToken: string | null,
  requiredScope: IntegrationScope
): Promise<IntegrationAuthResult> {
  if (!rawToken || !rawToken.startsWith(TOKEN_PREFIX)) {
    return {
      ok: false,
      status: 401,
      error: "Missing or invalid Bearer token.",
    };
  }

  const tokenHash = hashIntegrationToken(rawToken);

  const { data: tokenData, error: tokenError } = await supabaseAdmin
    .from("integration_tokens")
    .select(
      "id, user_id, name, client_type, token_hash, scopes, allowed_project_ids, expires_at, revoked_at"
    )
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (tokenError) {
    return {
      ok: false,
      status: 401,
      error: "Integration authentication unavailable.",
    };
  }

  const tokenRow = tokenData as TokenRow | null;
  if (!tokenRow) {
    return {
      ok: false,
      status: 401,
      error: "Invalid integration token.",
    };
  }

  if (tokenRow.revoked_at) {
    return {
      ok: false,
      status: 401,
      error: "Integration token has been revoked.",
    };
  }

  if (tokenRow.expires_at) {
    const expiresMs = Date.parse(tokenRow.expires_at);
    if (!Number.isNaN(expiresMs) && expiresMs <= Date.now()) {
      return {
        ok: false,
        status: 401,
        error: "Integration token has expired.",
      };
    }
  }

  const { data: profileData, error: profileError } = await supabaseAdmin
    .from("profiles")
    .select("id, email, role")
    .eq("id", tokenRow.user_id)
    .maybeSingle();

  const profile = profileData as ProfileRow | null;
  if (profileError || !profile) {
    return {
      ok: false,
      status: 403,
      error: "Associated user profile not found.",
    };
  }

  if (!isInternal(profile.role)) {
    return {
      ok: false,
      status: 403,
      error: "External client accounts are not permitted to use integration tokens.",
    };
  }

  // Verify the owning auth user is not banned/access-denied (fail closed).
  const authAdmin = (
    supabaseAdmin as unknown as {
      auth?: {
        admin?: {
          getUserById?: (userId: string) => Promise<{
            data?: { user?: { banned_until?: string | null; app_metadata?: Record<string, unknown> } | null };
            error?: { message?: string } | null;
          }>;
        };
      };
    }
  ).auth?.admin;

  if (!authAdmin?.getUserById) {
    return {
      ok: false,
      status: 403,
      error: "Unable to verify user access status for integration token.",
    };
  }

  const authUserResult = await authAdmin.getUserById(tokenRow.user_id);
  const authUser = authUserResult.data?.user;
  if (
    authUserResult.error ||
    !authUser ||
    isUserAccessDenied({
      banned_until: authUser.banned_until ?? undefined,
      app_metadata: authUser.app_metadata ?? {},
    })
  ) {
    return {
      ok: false,
      status: 403,
      error: "Associated user account is disabled or unavailable.",
    };
  }

  const scopes = (tokenRow.scopes ?? []).filter(
    (s): s is IntegrationScope => s === "read" || s === "write"
  );

  if (!scopes.includes(requiredScope)) {
    return {
      ok: false,
      status: 403,
      error: `Integration token does not have required '${requiredScope}' scope.`,
    };
  }

  // Best-effort awaited last_used_at update (awaited so serverless does not drop on flush)
  try {
    await supabaseAdmin
      .from("integration_tokens")
      .update({ last_used_at: new Date().toISOString() })
      .eq("id", tokenRow.id);
  } catch {
    /* audit timestamp failure must not block authorized read */
  }

  return {
    ok: true,
    principal: {
      tokenId: tokenRow.id,
      userId: profile.id,
      email: profile.email ?? "",
      role: profile.role === "admin" ? "admin" : "internal",
      clientType: tokenRow.client_type,
      scopes,
      allowedProjectIds:
        Array.isArray(tokenRow.allowed_project_ids) &&
        tokenRow.allowed_project_ids.length > 0
          ? tokenRow.allowed_project_ids
          : null,
    },
  };
}
