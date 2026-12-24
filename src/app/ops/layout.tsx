import { Suspense } from "react";
import type { Metadata } from "next";
import { Sidebar, SidebarShell } from "@/components/ops/Sidebar";
import { OpsChrome } from "@/components/ops/OpsChrome";
import { UserBadge, UserBadgeSkeleton } from "@/components/ops/UserBadge";

export const metadata: Metadata = { title: { default: "Ops console", template: "%s · Ops console" } };

export default function OpsLayout({ children }: LayoutProps<"/ops">) {
  const user = (
    <Suspense fallback={<UserBadgeSkeleton />}>
      <UserBadge />
    </Suspense>
  );
  return (
    <OpsChrome>
      <a href="#main" className="sr-only z-50 rounded-md bg-surface px-3 py-2 text-sm focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to content
      </a>
      <div className="min-h-dvh bg-canvas lg:flex">
        <Suspense fallback={<SidebarShell userSlot={user} />}>
          <Sidebar userSlot={user} />
        </Suspense>
        <main id="main" className="min-w-0 flex-1">
          {children}
        </main>
      </div>
    </OpsChrome>
  );
}
