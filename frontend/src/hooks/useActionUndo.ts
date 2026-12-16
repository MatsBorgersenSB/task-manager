"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ACTION_UNDO_DURATION_MS } from "@/lib/tasks/actionUndo";

export type ActionUndoAction = {
  id: string;
  title?: string;
  message: string;
  expiresAt: number;
  durationMs: number;
};

type PushUndoPayload = {
  title?: string;
  message: string;
  onUndo: () => void | Promise<void>;
  onCommit?: () => void | Promise<void>;
  durationMs?: number;
};

type Handlers = {
  onUndo: () => void | Promise<void>;
  onCommit?: () => void | Promise<void>;
};

export function useActionUndo() {
  const [action, setAction] = useState<ActionUndoAction | null>(null);
  const [undoing, setUndoing] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handlersRef = useRef<Handlers | null>(null);
  const committingRef = useRef(false);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const flushCommit = useCallback(async () => {
    const handlers = handlersRef.current;
    handlersRef.current = null;
    clearTimer();
    setAction(null);
    if (!handlers?.onCommit || committingRef.current) return;
    committingRef.current = true;
    try {
      await handlers.onCommit();
    } finally {
      committingRef.current = false;
    }
  }, [clearTimer]);

  const dismiss = useCallback(() => {
    void flushCommit();
  }, [flushCommit]);

  const pushUndo = useCallback(
    (payload: PushUndoPayload) => {
      if (handlersRef.current?.onCommit) {
        void flushCommit();
      } else {
        handlersRef.current = null;
        clearTimer();
      }

      const durationMs = payload.durationMs ?? ACTION_UNDO_DURATION_MS;
      const next: ActionUndoAction = {
        id: `undo-${Date.now()}`,
        title: payload.title,
        message: payload.message,
        expiresAt: Date.now() + durationMs,
        durationMs,
      };
      handlersRef.current = {
        onUndo: payload.onUndo,
        onCommit: payload.onCommit,
      };
      setAction(next);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        void flushCommit();
      }, durationMs);
    },
    [clearTimer, flushCommit]
  );

  const undo = useCallback(async () => {
    const handlers = handlersRef.current;
    handlersRef.current = null;
    clearTimer();
    setAction(null);
    if (!handlers?.onUndo) return;
    setUndoing(true);
    try {
      await handlers.onUndo();
    } finally {
      setUndoing(false);
    }
  }, [clearTimer]);

  useEffect(
    () => () => {
      clearTimer();
      const handlers = handlersRef.current;
      handlersRef.current = null;
      if (handlers?.onCommit) {
        void handlers.onCommit();
      }
    },
    [clearTimer]
  );

  return { action, undoing, pushUndo, undo, dismiss };
}

/** @deprecated Prefer useActionUndo — kept as a stable alias during migration. */
export const useHierarchyUndo = useActionUndo;
