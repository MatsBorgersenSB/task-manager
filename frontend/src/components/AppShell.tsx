import type { ReactNode } from "react";
import AppHeader from "@/components/AppHeader";
import UserAccountMenu from "@/components/UserAccountMenu";
import AccessTrackingProvider from "@/components/access/AccessTrackingProvider";
import OnlineUsersDropdown from "@/components/OnlineUsersDropdown";
import {
  ChatPanelProvider,
  ChatToggleButton,
} from "@/components/chat/ChatPanelContext";
import InternalChatPanel from "@/components/chat/InternalChatPanel";
import NotificationCenter from "@/components/NotificationCenter";
import { isInternal } from "@/lib/roles";
import { appShellViewportLockClasses } from "@/lib/tasks/tableViewportLayout";
import { ui } from "@/lib/ui/classes";

type MaxWidth = "5xl" | "6xl" | "7xl";

type AppShellProps = {
  pageTitle?: ReactNode;
  pageDescription?: string;
  userEmail?: string;
  userRole?: string;
  headerToolbar?: ReactNode;
  headerActions?: ReactNode;
  maxWidth?: MaxWidth;
  /** Use full viewport width (no max-w-* / mx-auto centering). */
  fullWidth?: boolean;
  /**
   * Lock the page to the viewport so only an inner region (e.g. table body)
   * scrolls. Used by the task table workspace.
   */
  lockViewport?: boolean;
  children: ReactNode;
  mainClassName?: string;
};

const maxWidthClass: Record<MaxWidth, string> = {
  "5xl": "max-w-5xl",
  "6xl": "max-w-6xl",
  "7xl": "max-w-7xl",
};

export default function AppShell({
  pageTitle,
  pageDescription,
  userEmail,
  userRole,
  headerToolbar,
  headerActions,
  maxWidth = "7xl",
  fullWidth = false,
  lockViewport = false,
  children,
  mainClassName = "",
}: AppShellProps) {
  const chatEnabled = isInternal(userRole);
  const viewportLock = appShellViewportLockClasses(lockViewport);
  const mainLayoutClass = fullWidth
    ? "w-full px-3 pt-1.5 pb-1.5 sm:px-3"
    : `${ui.container} ${maxWidthClass[maxWidth]}`;

  return (
    <ChatPanelProvider enabled={chatEnabled}>
      {userEmail ? <AccessTrackingProvider /> : null}
      <div className={viewportLock.page}>
        <AppHeader
          pageTitle={pageTitle}
          pageDescription={pageDescription}
          userRole={userRole}
          toolbar={headerToolbar}
          actions={
            <div className="relative flex flex-wrap items-center gap-2 sm:gap-3">
              <OnlineUsersDropdown />
              {userEmail ? (
                <NotificationCenter isInternalUser={chatEnabled} />
              ) : null}
              <ChatToggleButton enabled={chatEnabled} />
              {userEmail ? (
                <UserAccountMenu email={userEmail} role={userRole} />
              ) : null}
              {headerActions}
            </div>
          }
          fullWidth={fullWidth}
        />
        <main
          className={`${mainLayoutClass} ${
            fullWidth ? ui.workspaceStackCompact : ui.workspaceStack
          } ${viewportLock.main} ${mainClassName}`}
        >
          {children}
        </main>
        <InternalChatPanel enabled={chatEnabled} />
      </div>
    </ChatPanelProvider>
  );
}
