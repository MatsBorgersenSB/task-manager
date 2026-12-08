"use client";

type FieldScopeToggleProps = {
  /** When false, only SB Internal fields are shown (Client-facing fields hidden). */
  showClientFields: boolean;
  onChange: (showClientFields: boolean) => void;
  size?: "sm" | "xs";
};

/**
 * Segmented selector for internal staff on shared projects to switch between
 * "SB Internal only" (hides Client-facing fields) and "All fields" (SB + Client-facing).
 */
export default function FieldScopeToggle({
  showClientFields,
  onChange,
  size = "sm",
}: FieldScopeToggleProps) {
  const buttonPadding =
    size === "xs" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs";

  return (
    <div
      role="group"
      aria-label="Field view mode"
      className="inline-flex shrink-0 items-center rounded-md border border-border bg-slate-100/80 p-0.5"
    >
      <button
        type="button"
        aria-pressed={!showClientFields}
        onClick={() => onChange(false)}
        title="Show only SB Internal fields (hide Client-facing fields: Client Status, Priority, Responsible, Client Comment)"
        className={`rounded font-semibold transition ${buttonPadding} ${
          !showClientFields
            ? "bg-amber-100 text-amber-950 shadow-sm ring-1 ring-amber-300/80"
            : "text-muted hover:text-primary"
        }`}
      >
        SB Internal only
      </button>
      <button
        type="button"
        aria-pressed={showClientFields}
        onClick={() => onChange(true)}
        title="Show both SB Internal and Client-facing fields"
        className={`rounded font-semibold transition ${buttonPadding} ${
          showClientFields
            ? "bg-emerald-50 text-emerald-900 shadow-sm ring-1 ring-emerald-300/80"
            : "text-muted hover:text-primary"
        }`}
      >
        All fields
      </button>
    </div>
  );
}
