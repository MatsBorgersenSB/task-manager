"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fieldLabel } from "@/lib/tasks/labels";
import {
  isActivityVisibleToClient,
  type TaskActivityEventType,
} from "@/lib/tasks/activityEvents";
import { formatVisibilityScope } from "@/lib/tasks/visibility";
import { supabaseErrorMessage } from "@/lib/tasks/db-mapper";
import {
  isMissingColumnError,
  isMissingTableError,
  isSchemaFeatureMarkedMissing,
  markSchemaFeatureMissing,
  selectWithColumnFallback,
} from "@/lib/supabase/schemaFallback";
import { hierarchyShortName } from "@/lib/tasks/hierarchyDisplay";
import { formatPanelTimestamp } from "@/lib/tasks/taskPanel";
import type { TaskViewMode } from "@/lib/tasks/types";
import {
  loadUserProfiles,
  PROFILE_DISPLAY_NAME_FEATURE,
  resolveDisplayName,
} from "@/lib/tasks/userAttribution";

export type TaskActivityLog = {
  id: string;
  task_id: string;
  field_name: string;
  old_value: string | null;
  new_value: string | null;
  created_at: string;
  changed_by: string | null;
  changed_by_email: string | null;
  changed_by_name: string | null;
  event_type: TaskActivityEventType;
  client_visible: boolean;
};

type ActivityLogRow = {
  id: string;
  task_id: string;
  field_name: string;
  old_value: string | null;
  new_value: string | null;
  created_at: string;
  changed_by: string | null;
  event_type?: string | null;
  client_visible?: boolean | null;
  changer:
    | { email: string; display_name?: string | null }
    | { email: string; display_name?: string | null }[]
    | null;
};

function normalizeEventType(value: string | null | undefined): TaskActivityEventType {
  const allowed: TaskActivityEventType[] = [
    "field_change",
    "task_created",
    "status_changed",
    "due_date_changed",
    "responsible_changed",
    "comment_added",
    "link_added",
    "subtask_created",
    "converted_to_subtask",
    "promoted_to_main",
    "moved_subtask",
  ];
  if (value && allowed.includes(value as TaskActivityEventType)) {
    return value as TaskActivityEventType;
  }
  return "field_change";
}

function mapActivityLogRow(row: ActivityLogRow): TaskActivityLog {
  const changer = row.changer;
  const profile = Array.isArray(changer) ? changer[0] : changer;
  const email = profile?.email ?? null;

  return {
    id: row.id,
    task_id: row.task_id,
    field_name: row.field_name,
    old_value: row.old_value,
    new_value: row.new_value,
    created_at: row.created_at,
    changed_by: row.changed_by,
    changed_by_email: email,
    changed_by_name: email ? resolveDisplayName(email, profile?.display_name) : null,
    event_type: normalizeEventType(row.event_type),
    client_visible: row.client_visible !== false,
  };
}

export type TaskActivityFetchResult = {
  logs: TaskActivityLog[];
  /** True when the activity_logs table has not been created in Supabase yet. */
  tableMissing: boolean;
};

function isActivityLogsMissingError(error: { message: string; code?: string }): boolean {
  return isMissingTableError(error, "activity_logs");
}

const ACTIVITY_BASE_COLUMNS =
  "id, task_id, field_name, old_value, new_value, created_at, changed_by";

const ACTIVITY_COLUMN_SETS = [
  `${ACTIVITY_BASE_COLUMNS}, event_type, client_visible`,
  `${ACTIVITY_BASE_COLUMNS}, event_type`,
  ACTIVITY_BASE_COLUMNS,
] as const;

function displayActivityValue(value: string | null | undefined): string {
  if (value == null || value.trim() === "") {
    return "empty";
  }
  return value.trim();
}

export function formatActivityEntry(log: TaskActivityLog): string {
  const label = fieldLabel(log.field_name);
  const formatValue = (value: string | null | undefined) =>
    log.field_name === "Visibility"
      ? formatVisibilityScope(value)
      : displayActivityValue(value);
  const oldValue = formatValue(log.old_value);
  const newValue = formatValue(log.new_value);
  return `${label} changed from ${oldValue} to ${newValue}`;
}

export function formatActivityUser(log: TaskActivityLog): string {
  if (log.changed_by_name?.trim()) {
    return log.changed_by_name.trim();
  }
  const email = log.changed_by_email?.trim();
  if (email && email.length > 0) {
    return resolveDisplayName(email);
  }
  return "Unknown user";
}

function parentLabelFromLog(value: string | null | undefined): string | null {
  if (!value?.trim()) return null;
  return hierarchyShortName(value.trim());
}

export function formatHistoryHeadline(log: TaskActivityLog): string {
  const user = formatActivityUser(log);

  switch (log.event_type) {
    case "task_created":
      return `${user} created this task`;
    case "comment_added":
      return `${user} added ${log.field_name.toLowerCase()}`;
    case "link_added":
      return `${user} added a link`;
    case "subtask_created":
      return `${user} created subtask`;
    case "converted_to_subtask": {
      const parent = parentLabelFromLog(log.new_value);
      return parent
        ? `${user} converted task to subtask under ${parent}.`
        : `${user} converted task to subtask.`;
    }
    case "promoted_to_main": {
      const former = parentLabelFromLog(log.old_value);
      return former
        ? `${user} promoted subtask to main task (was under ${former}).`
        : `${user} promoted subtask to main task.`;
    }
    case "moved_subtask": {
      const from = parentLabelFromLog(log.old_value) ?? "main level";
      const to = parentLabelFromLog(log.new_value) ?? "main level";
      return `${user} moved task from ${from} to ${to}.`;
    }
    case "status_changed":
      return `${user} changed ${fieldLabel("status")}`;
    case "due_date_changed":
      return `${user} changed ${fieldLabel("Date Due")}`;
    case "responsible_changed":
      return `${user} changed ${fieldLabel("Responsible")}`;
    default:
      return `${user} changed ${fieldLabel(log.field_name)}`;
  }
}

/** Secondary line for history entries (who/when is in headline + date). */
export function formatHistoryDetail(log: TaskActivityLog): string | null {
  switch (log.event_type) {
    case "converted_to_subtask":
      if (log.old_value?.trim()) {
        return `Previously: ${hierarchyShortName(log.old_value)}`;
      }
      return log.new_value ? `New parent: ${hierarchyShortName(log.new_value)}` : null;
    case "promoted_to_main":
      return log.old_value
        ? `Former parent: ${hierarchyShortName(log.old_value)}`
        : null;
    case "moved_subtask":
      if (log.old_value && log.new_value) {
        return `${hierarchyShortName(log.old_value)} → ${hierarchyShortName(log.new_value)}`;
      }
      return null;
    default:
      return null;
  }
}

export function formatHistoryDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function filterActivityLogsForMode(
  logs: TaskActivityLog[],
  mode: TaskViewMode
): TaskActivityLog[] {
  if (mode === "internal") return logs;
  return logs.filter((log) =>
    isActivityVisibleToClient(log.event_type, log.field_name, log.client_visible)
  );
}

export async function fetchTaskActivityLogs(
  taskId: string,
  mode: TaskViewMode = "internal"
): Promise<TaskActivityFetchResult> {
  const supabase = createClient();

  async function loadRows(withProfileJoin: boolean): Promise<ActivityLogRow[]> {
    try {
      const profileCols = isSchemaFeatureMarkedMissing(PROFILE_DISPLAY_NAME_FEATURE)
        ? "email"
        : "email, display_name";
      const { data } = await selectWithColumnFallback(ACTIVITY_COLUMN_SETS, (columns) => {
        const select = withProfileJoin
          ? `${columns}, changer:profiles!activity_logs_changed_by_fkey(${profileCols})`
          : columns;
        return supabase
          .from("activity_logs")
          .select(select)
          .eq("task_id", taskId)
          .order("created_at", { ascending: false });
      });
      return (data ?? []) as ActivityLogRow[];
    } catch (error) {
      if (
        withProfileJoin &&
        error instanceof Error &&
        isMissingColumnError({ message: error.message }, "display_name") &&
        !isSchemaFeatureMarkedMissing(PROFILE_DISPLAY_NAME_FEATURE)
      ) {
        markSchemaFeatureMissing(PROFILE_DISPLAY_NAME_FEATURE);
        return loadRows(true);
      }
      if (withProfileJoin && error instanceof Error) {
        return loadRows(false);
      }
      throw error;
    }
  }

  try {
    let rows = await loadRows(true);

    const needsProfileFallback = rows.some(
      (row) => row.changed_by && !row.changer
    );
    if (needsProfileFallback) {
      const userIds = [
        ...new Set(
          rows.map((row) => row.changed_by).filter((id): id is string => Boolean(id))
        ),
      ];
      const profilesById = await loadUserProfiles(userIds);
      rows = rows.map((row) => ({
        ...row,
        changer: row.changed_by
          ? {
              email: profilesById.get(row.changed_by)?.email ?? "",
              display_name: profilesById.get(row.changed_by)?.display_name ?? null,
            }
          : null,
      }));
    }

    return {
      logs: filterActivityLogsForMode(
        rows.map((row) => mapActivityLogRow(row)),
        mode
      ),
      tableMissing: false,
    };
  } catch (error) {
    if (error instanceof Error && isActivityLogsMissingError({ message: error.message })) {
      return { logs: [], tableMissing: true };
    }
    throw error;
  }
}

export function useTaskActivity(
  taskId: string | null,
  mode: TaskViewMode = "internal",
  refreshKey?: string | null
) {
  const [logs, setLogs] = useState<TaskActivityLog[]>([]);
  const [loading, setLoading] = useState(Boolean(taskId));
  const [error, setError] = useState<string | null>(null);
  const [tableMissing, setTableMissing] = useState(false);

  const loadLogs = useCallback(async () => {
    if (!taskId) {
      setLogs([]);
      setLoading(false);
      setTableMissing(false);
      return;
    }

    setError(null);
    try {
      const result = await fetchTaskActivityLogs(taskId, mode);
      setLogs(result.logs);
      setTableMissing(result.tableMissing);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load activity.");
      setTableMissing(false);
    } finally {
      setLoading(false);
    }
  }, [taskId, mode]);

  useEffect(() => {
    if (!taskId) {
      setLogs([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    void loadLogs();
  }, [loadLogs, refreshKey, taskId, mode]);

  return { logs, loading, error, tableMissing, reload: loadLogs };
}

export { formatPanelTimestamp };
