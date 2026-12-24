"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { BarChart3, FlaskConical, Inbox, Menu, Store, X } from "lucide-react";
import { Logo } from "@/components/brand/Logo";

const NAV = [
  { href: "/ops", label: "Queue", icon: Inbox, exact: true },
  { href: "/ops/metrics", label: "Metrics", icon: BarChart3 },
  { href: "/ops/brands", label: "Brands", icon: Store },
  { href: "/ops/evals", label: "Evals", icon: FlaskConical },
];

function NavLinks({ active, onNavigate }: { active: string | null; onNavigate?: () => void }) {
  return (
    <nav className="flex flex-col gap-0.5" aria-label="Ops console">
      {NAV.map(({ href, label, icon: Icon, exact }) => {
        const isActive = active !== null && (exact ? active === href || active.startsWith("/ops/c/") : active.startsWith(href));
        return (
          <Link
            key={href}
            href={href}
            onClick={onNavigate}
            aria-current={isActive ? "page" : undefined}
            className={clsx(
              "flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors",
              isActive ? "bg-white text-zinc-900 shadow-sm ring-1 ring-zinc-200" : "text-zinc-600 hover:bg-zinc-200/50 hover:text-zinc-900",
            )}
          >
            <Icon className={clsx("size-4", isActive ? "text-emerald-600" : "text-zinc-400")} />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Static fallback used while the pathname is not known (prerender). */
export function SidebarShell({ userSlot }: { userSlot?: ReactNode }) {
  return <SidebarFrame active={null} userSlot={userSlot} />;
}

export function Sidebar({ userSlot }: { userSlot?: ReactNode }) {
  const pathname = usePathname();
  return <SidebarFrame active={pathname} userSlot={userSlot} />;
}

function SidebarFrame({ active, userSlot }: { active: string | null; userSlot?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {/* Phone / tablet: compact top bar with a drawer. */}
      <div className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-zinc-200 bg-white/90 px-4 backdrop-blur lg:hidden">
        <Link href="/ops">
          <Logo />
        </Link>
        <button type="button" onClick={() => setOpen(true)} className="rounded-lg p-2 text-zinc-600 hover:bg-zinc-100" aria-label="Open menu">
          <Menu className="size-5" />
        </button>
      </div>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-zinc-900/30" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 flex w-72 flex-col bg-zinc-50 p-4 shadow-xl">
            <div className="mb-6 flex items-center justify-between">
              <Logo />
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg p-2 text-zinc-600 hover:bg-zinc-200" aria-label="Close menu">
                <X className="size-5" />
              </button>
            </div>
            <NavLinks active={active} onNavigate={() => setOpen(false)} />
            <div className="mt-auto">{userSlot}</div>
          </div>
        </div>
      )}
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-zinc-200 bg-zinc-50 px-3 py-4 lg:flex">
        <Link href="/ops" className="mb-7 px-1.5">
          <Logo />
        </Link>
        <p className="mb-1.5 px-2.5 text-[11px] font-medium uppercase tracking-wider text-zinc-400">NDR desk</p>
        <NavLinks active={active} />
        <div className="mt-auto">{userSlot}</div>
      </aside>
    </>
  );
}
