import { Suspense } from "react";
import type { Metadata } from "next";
import { Sidebar, SidebarShell } from "@/components/ops/Sidebar";
import { UserBadge, UserBadgeSkeleton } from "@/components/ops/UserBadge";

export const metadata: Metadata = { title: { default: "Ops console", template: "%s · Ops console" } };

export default function OpsLayout({ children }: LayoutProps<"/ops">) {
  const user = (
    <Suspense fallback={<UserBadgeSkeleton />}>
      <UserBadge />
    </Suspense>
  );
  return (
    <div className="min-h-dvh bg-zinc-50/70 lg:flex">
      <Suspense fallback={<SidebarShell userSlot={user} />}>
        <Sidebar userSlot={user} />
      </Suspense>
      <main className="min-w-0 flex-1">{children}</main>
    </div>
  );
}
