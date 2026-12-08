import type { SupabaseClient } from "@supabase/supabase-js";
import type { IntegrationPrincipal } from "@/lib/integrations/auth";
import {
  getTaskDetails,
  listAccessibleProjects,
  listProjectChanges,
  listProjectTasks,
} from "@/lib/integrations/readService";

const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
]);
const DEFAULT_PROTOCOL_VERSION = "2025-03-26";
const SERVER_INFO = {
  name: "standard-bio-task-manager",
  version: "1.0.0-phase1-readonly",
};

type JsonRpcId = string | number | null;

export type JsonRpcRequest = {
  jsonrpc?: string;
  id?: JsonRpcId;
  method?: string;
  params?: Record<string, unknown>;
};

export type McpHandlerDeps = {
  supabase: SupabaseClient;
  principal: IntegrationPrincipal;
};

export type McpHttpResponse = {
  status: number;
  body: Record<string, unknown> | null;
};

const READ_ONLY_TOOL_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export const MCP_PHASE1_TOOLS = [
  {
    name: "list_projects",
    description:
      "List all active Task Manager projects accessible to this token, including immutable project ID, name, status, and whether the project is shared with external clients.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    annotations: READ_ONLY_TOOL_ANNOTATIONS,
  },
  {
    name: "list_tasks",
    description:
      "List tasks in a project with immutable UUIDs, exact Task Manager display numbers (preserved even when completed tasks are excluded), normalized priorities, ISO dates (YYYY-MM-DD), visibility_scope, links, and nested subtasks.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: {
          type: "string",
          description: "Project UUID returned by list_projects.",
        },
        include_completed: {
          type: "boolean",
          description: "Include completed tasks (default: true).",
          default: true,
        },
        include_subtasks: {
          type: "boolean",
          description: "Include nested subtasks under each task (default: true).",
          default: true,
        },
      },
      required: ["project_id"],
      additionalProperties: false,
    },
    annotations: READ_ONLY_TOOL_ANNOTATIONS,
  },
  {
    name: "get_task",
    description:
      "Fetch a single task by immutable UUID with all fields, exact display number, nested subtasks, links, and comments.",
    inputSchema: {
      type: "object",
      properties: {
        task_id: {
          type: "string",
          description: "Task UUID.",
        },
      },
      required: ["task_id"],
      additionalProperties: false,
    },
    annotations: READ_ONLY_TOOL_ANNOTATIONS,
  },
  {
    name: "list_changes",
    description:
      "List tasks updated since an ISO-8601 timestamp across accessible projects (or a single project), returning a next_cursor for incremental sync.",
    inputSchema: {
      type: "object",
      properties: {
        since: {
          type: "string",
          description: "ISO-8601 timestamp, e.g. 2026-11-29T00:00:00Z.",
        },
        project_id: {
          type: "string",
          description: "Optional project UUID to filter changes.",
        },
        limit: {
          type: "number",
          description: "Maximum tasks to return (1-250, default: 100).",
          default: 100,
        },
      },
      required: ["since"],
      additionalProperties: false,
    },
    annotations: READ_ONLY_TOOL_ANNOTATIONS,
  },
] as const;

function jsonRpcSuccess(id: JsonRpcId, result: Record<string, unknown>): McpHttpResponse {
  return {
    status: 200,
    body: {
      jsonrpc: "2.0",
      id,
      result,
    },
  };
}

function jsonRpcError(
  id: JsonRpcId,
  code: number,
  message: string,
  httpStatus = 200
): McpHttpResponse {
  return {
    status: httpStatus,
    body: {
      jsonrpc: "2.0",
      id,
      error: { code, message },
    },
  };
}

function toolResult(payload: Record<string, unknown>) {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(payload, null, 2),
      },
    ],
    structuredContent: payload,
  };
}

function toolError(message: string) {
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: message,
      },
    ],
  };
}

export async function handleMcpJsonRpcRequest(
  rawBody: unknown,
  deps: McpHandlerDeps
): Promise<McpHttpResponse> {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return jsonRpcError(null, -32600, "Invalid JSON-RPC request.", 400);
  }

  const req = rawBody as JsonRpcRequest;
  const id: JsonRpcId = req.id === undefined ? null : req.id;

  if (req.jsonrpc !== "2.0" || typeof req.method !== "string") {
    return jsonRpcError(id, -32600, "Invalid JSON-RPC 2.0 envelope.", 400);
  }

  // Notifications have no id and expect 202 Accepted with no body
  if (req.method.startsWith("notifications/")) {
    return { status: 202, body: null };
  }

  if (req.method === "ping") {
    return jsonRpcSuccess(id, {});
  }

  if (req.method === "initialize") {
    const requestedVersion =
      typeof req.params?.protocolVersion === "string"
        ? req.params.protocolVersion
        : "";
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)
      ? requestedVersion
      : DEFAULT_PROTOCOL_VERSION;
    return jsonRpcSuccess(id, {
      protocolVersion,
      capabilities: {
        tools: { listChanged: false },
      },
      serverInfo: SERVER_INFO,
      instructions:
        "Standard Bio Task Manager read-only MCP server (Phase 1). All task UUIDs are immutable. Pay attention to is_client_visible and visibility_scope on every task.",
    });
  }

  if (req.method === "tools/list") {
    return jsonRpcSuccess(id, {
      tools: MCP_PHASE1_TOOLS,
    });
  }

  if (req.method === "tools/call") {
    const params = req.params ?? {};
    const toolName = typeof params.name === "string" ? params.name : "";
    const args =
      params.arguments && typeof params.arguments === "object"
        ? (params.arguments as Record<string, unknown>)
        : {};

    if (!MCP_PHASE1_TOOLS.some((t) => t.name === toolName)) {
      return jsonRpcError(
        id,
        -32601,
        `Unknown or disabled tool: '${toolName}'. Only Phase 1 read-only tools are enabled.`
      );
    }

    try {
      if (toolName === "list_projects") {
        const projects = await listAccessibleProjects(
          deps.supabase,
          deps.principal
        );
        return jsonRpcSuccess(
          id,
          toolResult({
            count: projects.length,
            projects,
          })
        );
      }

      if (toolName === "list_tasks") {
        const projectId =
          typeof args.project_id === "string" ? args.project_id : "";
        const includeCompleted =
          typeof args.include_completed === "boolean"
            ? args.include_completed
            : true;
        const includeSubtasks =
          typeof args.include_subtasks === "boolean"
            ? args.include_subtasks
            : true;

        const data = await listProjectTasks(deps.supabase, deps.principal, {
          projectId,
          includeCompleted,
          includeSubtasks,
        });
        return jsonRpcSuccess(id, toolResult(data));
      }

      if (toolName === "get_task") {
        const taskId = typeof args.task_id === "string" ? args.task_id : "";
        const data = await getTaskDetails(deps.supabase, deps.principal, {
          taskId,
        });
        return jsonRpcSuccess(id, toolResult(data));
      }

      if (toolName === "list_changes") {
        const since = typeof args.since === "string" ? args.since : "";
        const projectId =
          typeof args.project_id === "string" ? args.project_id : undefined;
        const limit =
          typeof args.limit === "number" ? args.limit : undefined;
        const data = await listProjectChanges(deps.supabase, deps.principal, {
          since,
          projectId,
          limit,
        });
        return jsonRpcSuccess(id, toolResult(data));
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Tool execution failed.";
      return jsonRpcSuccess(id, toolError(message));
    }
  }

  return jsonRpcError(id, -32601, `Method not found: '${req.method}'.`);
}
