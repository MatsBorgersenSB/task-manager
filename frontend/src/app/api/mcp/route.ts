import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/admin/delete-auth-user";
import {
  authenticateIntegrationToken,
  extractBearerToken,
} from "@/lib/integrations/auth";
import { handleMcpJsonRpcRequest } from "@/lib/integrations/mcpServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const rawToken = extractBearerToken(request);
  if (!rawToken) {
    return NextResponse.json(
      { error: "Authorization: Bearer <token> header is required." },
      { status: 401, headers: { "WWW-Authenticate": "Bearer" } }
    );
  }

  let supabaseAdmin;
  try {
    supabaseAdmin = createServiceRoleClient();
  } catch {
    return NextResponse.json(
      { error: "Server integration configuration is incomplete." },
      { status: 500 }
    );
  }

  const auth = await authenticateIntegrationToken(
    supabaseAdmin,
    rawToken,
    "read"
  );
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.error },
      {
        status: auth.status,
        headers: auth.status === 401 ? { "WWW-Authenticate": "Bearer" } : undefined,
      }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Invalid JSON body." },
      },
      { status: 400 }
    );
  }

  const response = await handleMcpJsonRpcRequest(body, {
    supabase: supabaseAdmin,
    principal: auth.principal,
  });

  if (response.status === 202 || response.body === null) {
    return new NextResponse(null, { status: response.status });
  }

  return NextResponse.json(response.body, { status: response.status });
}

export async function GET() {
  return NextResponse.json(
    {
      error: "Use POST with JSON-RPC 2.0 and Authorization: Bearer <token>.",
    },
    { status: 405, headers: { Allow: "POST" } }
  );
}
