import type { ReactNode } from "react";
import { requireAdminAccess } from "@/lib/profiles-server";

/** Server-side subtree guard ensuring all `/admin/*` routes require admin access. */
export default async function AdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requireAdminAccess();
  return <>{children}</>;
}
