/**
 * Provision a scoped, hashed integration token for an internal/admin user.
 *
 * RUN (from frontend/):
 *   npm run create-integration-token -- --email walter@standard.bio --name "Walter Claude Read-Only"
 *
 * Optional flags:
 *   --client claude_mcp|second_brain|api   (default: claude_mcp)
 *   --scope read                           (Phase 1 default: read; use read,write only when Phase 2 is enabled)
 *   --projects <uuid1,uuid2>               (optional comma-separated project UUID allowlist)
 *   --expires-days <number>                (optional expiry in days)
 */

import { createHash, randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

function parseArgs(argv: string[]) {
  const map = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      map.set(key, "true");
    } else {
      map.set(key, next);
      i += 1;
    }
  }
  return map;
}

function createAdminClient() {
  const url =
    process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

  if (!url || !serviceRoleKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in frontend/.env.local."
    );
  }

  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const email = (args.get("email") ?? "").trim().toLowerCase();
  const name = (args.get("name") ?? "").trim();
  const clientType = (args.get("client") ?? "claude_mcp").trim();
  const rawScopes = (args.get("scope") ?? "read")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const rawProjects = (args.get("projects") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const expiresDaysRaw = args.get("expires-days");

  if (!email || !name) {
    console.error(
      'Usage: npm run create-integration-token -- --email user@standard.bio --name "Token Name" [--client claude_mcp|second_brain|api] [--scope read] [--projects uuid1,uuid2] [--expires-days 90]'
    );
    process.exit(1);
  }

  if (!["claude_mcp", "second_brain", "api"].includes(clientType)) {
    throw new Error(`Invalid --client value: ${clientType}`);
  }

  if (
    rawScopes.length === 0 ||
    rawScopes.some((s) => s !== "read" && s !== "write")
  ) {
    throw new Error("Invalid --scope value. Allowed values: read, write.");
  }

  let expiresAt: string | null = null;
  if (expiresDaysRaw) {
    const days = Number(expiresDaysRaw);
    if (!Number.isFinite(days) || days <= 0) {
      throw new Error("--expires-days must be a positive number.");
    }
    expiresAt = new Date(Date.now() + days * 86400 * 1000).toISOString();
  }

  const admin = createAdminClient();

  const { data: profiles, error: profileError } = await admin
    .from("profiles")
    .select("id, email, role")
    .ilike("email", email);

  if (profileError) {
    throw new Error(`Failed to look up profile: ${profileError.message}`);
  }
  if (!profiles || profiles.length === 0) {
    throw new Error(`No user profile found for email: ${email}`);
  }

  let profile = profiles[0];
  if (profiles.length > 1) {
    const { data: authData } = await admin.auth.admin.listUsers({
      page: 1,
      perPage: 200,
    });
    const authUser = (authData?.users ?? []).find(
      (u) => (u.email ?? "").trim().toLowerCase() === email
    );
    const matched = authUser
      ? profiles.find((p) => p.id === authUser.id)
      : undefined;
    if (matched) {
      profile = matched;
    }
  }
  if (profile.role !== "admin" && profile.role !== "internal") {
    throw new Error(
      `Refused: '${email}' has role '${profile.role}'. Integration tokens are restricted to internal/admin accounts.`
    );
  }

  const rawToken = `sbtm_${randomBytes(32).toString("base64url")}`;
  const tokenPrefix = rawToken.slice(0, 12);
  const tokenHash = createHash("sha256").update(rawToken, "utf8").digest("hex");

  const { data: inserted, error: insertError } = await admin
    .from("integration_tokens")
    .insert({
      user_id: profile.id,
      name,
      client_type: clientType,
      token_prefix: tokenPrefix,
      token_hash: tokenHash,
      scopes: rawScopes,
      allowed_project_ids: rawProjects.length > 0 ? rawProjects : null,
      expires_at: expiresAt,
      created_by: profile.id,
    })
    .select("id, token_prefix, scopes, client_type, expires_at")
    .single();

  if (insertError) {
    throw new Error(
      `Failed to store token (have you applied migration 063_integration_tokens_and_mcp.sql?): ${insertError.message}`
    );
  }

  console.log("\nIntegration token created successfully.\n");
  console.log(`  Token ID:    ${inserted.id}`);
  console.log(`  User:        ${profile.email} (${profile.role})`);
  console.log(`  Client:      ${inserted.client_type}`);
  console.log(`  Scopes:      ${(inserted.scopes as string[]).join(", ")}`);
  console.log(`  Expires:     ${inserted.expires_at ?? "Never"}`);
  console.log(`  Prefix:      ${inserted.token_prefix}...`);
  console.log("\nCOPY THIS TOKEN NOW (it will NOT be shown again):\n");
  console.log(`  ${rawToken}\n`);
  console.log("Pass in HTTP header only (never in URL query string):");
  console.log(`  Authorization: Bearer ${rawToken}\n`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
