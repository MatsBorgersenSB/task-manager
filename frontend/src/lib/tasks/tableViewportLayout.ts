/**
 * Class contracts for the height-locked table workspace.
 * When locked, document scroll is disabled so the app header, workspace chrome,
 * and table header stay fixed; only the table body scrolls.
 */

export function appShellViewportLockClasses(lockViewport: boolean): {
  page: string;
  main: string;
} {
  if (lockViewport) {
    return {
      page: "flex h-dvh max-h-dvh flex-col overflow-hidden bg-background text-primary",
      main: "flex min-h-0 flex-1 flex-col overflow-hidden",
    };
  }

  return {
    page: "min-h-screen overflow-visible bg-background text-primary",
    main: "overflow-visible",
  };
}

/** Slot under the table: shrinks the table area when expanded; never grows the page. */
export function projectDetailsBelowTableClasses(
  inLockedTableViewport: boolean
): string {
  if (!inLockedTableViewport) return "";
  return "shrink-0 max-h-[min(40vh,24rem)] overflow-y-auto";
}
