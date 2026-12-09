import { NextResponse } from "next/server";
import {
  compactTaskSelectColumnSets,
  filterClientVisibleCompactRows,
} from "@/lib/chatbot/compactColumns";
import { completeChatTask } from "@/lib/chatbot/completeChatTask";
import { getAIReply } from "@/lib/chatbot/reply";
import { filterCompactTaskHeaders } from "@/lib/chatbot/router";
import { getCurrentUserRoleServer } from "@/lib/profiles-server";
import { isInternal } from "@/lib/roles";
import {
  selectWithColumnFallback,
  type SelectQueryResult,
} from "@/lib/supabase/schemaFallback";
import { createClient } from "@/lib/supabase/server";
import {
  CLIENT_TASKS_RELATION,
  isMissingClientBoundaryError,
} from "@/lib/tasks/clientBoundary";
import { todayIso } from "@/lib/tasks/taskDates";
import { toCompactTaskHeader, type CompactTaskInput } from "@/types/task-compact";

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { message?: string; projectId?: string | null };
  try {
    body = (await request.json()) as { message?: string; projectId?: string | null };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const message = body.message?.trim();
  if (!message) {
    return NextResponse.json({ error: "Message is required" }, { status: 400 });
  }

  if (message.length > 2000) {
    return NextResponse.json({ error: "Message is too long" }, { status: 400 });
  }

  const projectId =
    typeof body.projectId === "string" && body.projectId.trim().length > 0
      ? body.projectId.trim()
      : null;

  const role = await getCurrentUserRoleServer();
  const mode = isInternal(role) ? "internal" : "client";
  const today = todayIso();
  const columnSets = compactTaskSelectColumnSets(mode);

  const reply = await getAIReply(message, {
    today,
    mode,
    completeTask: async (taskId) =>
      completeChatTask({
        supabase,
        taskId,
        projectId,
        mode,
        today,
        actorEmail: user.email ?? null,
      }),
    listCompactTasks: async (filter) => {
      try {
        const runListQuery = async (relation: "client_tasks" | "tasks") =>
          selectWithColumnFallback(
            columnSets,
            async (columns): Promise<SelectQueryResult> => {
              let query = (
                supabase.from(relation) as unknown as {
                  select: (cols: string) => typeof baseQuery;
                }
              ).select(columns);

              const baseQuery = supabase
                .from(relation)
                .select("*")
                .order("task_number", { ascending: true });
              void baseQuery;

              query = query.order("task_number", { ascending: true });

              if (projectId) {
                query = query.eq("project_id", projectId);
              }

              if (mode === "client" && columns.includes("visibility_scope")) {
                query = query.eq("visibility_scope", "internal_client");
              }

              if (filter === "today") {
                query = query.eq("date_due", today).neq("status", "Complete");
              } else if (filter === "overdue") {
                query = query.lt("date_due", today).neq("status", "Complete");
              } else if (filter !== "all") {
                query = query.neq("status", "Complete");
              }

              const result = await (query as unknown as Promise<SelectQueryResult>);
              return result;
            }
          );

        let data: unknown;
        if (mode === "client") {
          try {
            ({ data } = await runListQuery(CLIENT_TASKS_RELATION));
          } catch (err) {
            if (!isMissingClientBoundaryError(err as { message?: string; code?: string })) {
              throw err;
            }
            ({ data } = await runListQuery("tasks"));
          }
        } else {
          ({ data } = await runListQuery("tasks"));
        }

        if (!Array.isArray(data)) return [];
        const visibleRows = filterClientVisibleCompactRows(
          data as Array<CompactTaskInput & { visibility_scope?: string | null }>,
          mode
        );
        const headers = visibleRows.map((row) =>
          toCompactTaskHeader(row, { mode })
        );
        return filterCompactTaskHeaders(headers, filter, { today, mode });
      } catch (err) {
        console.error("[/api/chat] listCompactTasks failed:", err);
        return [];
      }
    },
  });

  return NextResponse.json({ reply });
}
