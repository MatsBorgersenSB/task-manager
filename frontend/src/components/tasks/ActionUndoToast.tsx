"use client";

import { createPortal } from "react-dom";
import { usePortalRoot } from "@/contexts/FullscreenOverlayContext";
import type { ActionUndoAction } from "@/hooks/useActionUndo";

type ActionUndoToastProps = {
  action: ActionUndoAction | null;
  undoing?: boolean;
  onUndo: () => void;
  onDismiss: () => void;
};

export default function ActionUndoToast({
  action,
  undoing = false,
  onUndo,
  onDismiss,
}: ActionUndoToastProps) {
  const portalRoot = usePortalRoot();

  if (!action) return null;

  const toast = (
    <div
      className="fixed bottom-6 left-1/2 z-[80] w-[min(92vw,26rem)] -translate-x-1/2 overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/95 text-sm text-white shadow-[0_18px_50px_rgba(0,0,0,0.35)] backdrop-blur-md"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          {action.title ? (
            <p className="font-semibold tracking-tight text-white">{action.title}</p>
          ) : null}
          <p className={action.title ? "truncate text-white/70" : "truncate"}>
            {action.message}
          </p>
        </div>
        <button
          type="button"
          onClick={onUndo}
          disabled={undoing}
          className="shrink-0 rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-zinc-900 transition hover:bg-white/90 disabled:opacity-60"
        >
          {undoing ? "Undoing…" : "Undo"}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="shrink-0 rounded-full p-1 text-white/55 transition hover:bg-white/10 hover:text-white"
          aria-label="Dismiss"
        >
          <span aria-hidden className="block px-1 text-base leading-none">
            ×
          </span>
        </button>
      </div>
      <div className="h-0.5 w-full bg-white/10" aria-hidden>
        <div
          key={action.id}
          className="h-full origin-left bg-white/55"
          style={{
            animationName: "action-undo-progress",
            animationDuration: `${action.durationMs}ms`,
            animationTimingFunction: "linear",
            animationFillMode: "forwards",
          }}
        />
      </div>
      <style>{`
        @keyframes action-undo-progress {
          from { transform: scaleX(1); }
          to { transform: scaleX(0); }
        }
      `}</style>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(toast, portalRoot);
}
