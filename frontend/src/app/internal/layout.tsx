import type { ReactNode } from "react";
import { requireInternalAccess } from "@/lib/profiles-server";

/** Server-side subtree guard ensuring all `/internal/*` routes require internal/admin access. */
export default async function InternalLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requireInternalAccess();
  return <>{children}</>;
}
