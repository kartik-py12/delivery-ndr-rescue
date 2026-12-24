"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { BarChart3, FlaskConical, Inbox, Keyboard, Menu, SlidersHorizontal, UserPlus, X } from "lucide-react";
import { Logo } from "@/components/brand/Logo";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { Kbd } from "@/components/ui/primitives";
import { useChrome } from "./OpsChrome";

const NAV = [
  { href: "/ops", label: "Queue", icon: Inbox, keys: "g q", match: (p: string) => p === "/ops" || p.startsWith("/ops/c/") },
  { href: "/ops/metrics", label: "Metrics", icon: BarChart3, keys: "g m", match: (p: string) => p.startsWith("/ops/metrics") },
  { href: "/ops/rules", label: "Brand rules", icon: SlidersHorizontal, keys: "g r", match: (p: string) => p.startsWith("/ops/rules") || p.startsWith("/ops/brands") },
  { href: "/ops/evals", label: "Evals", icon: FlaskConical, keys: "g e", match: (p: string) => p.startsWith("/ops/evals") },
];

function NavLinks({ active, onNavigate }: { active: string | null; onNavigate?: () => void }) {
  return (
    <nav className="flex flex-col gap-px" aria-label="Ops console">
      {NAV.map(({ href, label, icon: Icon, keys, match }) => {
        const on = active !== null && match(active);
        return (
          <Link
            key={href}
            href={href}
            onClick={onNavigate}
            aria-current={on ? "page" : undefined}
            className={clsx(
              "group flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] font-medium transition-colors",
              on ? "bg-surface text-ink shadow-[0_0_0_1px_var(--line)]" : "text-ink-2 hover:bg-subtle hover:text-ink",
            )}
          >
            <Icon className={clsx("size-4", on ? "text-accent-text" : "text-ink-3 group-hover:text-ink-2")} aria-hidden />
            <span className="flex-1">{label}</span>
            <span className="hidden font-mono text-[10px] text-ink-3 opacity-0 transition-opacity group-hover:opacity-100 lg:inline">{keys}</span>
          </Link>
        );
      })}
    </nav>
  );
}

function Actions({ onDone }: { onDone?: () => void }) {
  const { openShortcuts, openSimulate } = useChrome();
  return (
    <div className="space-y-px">
      <button
        type="button"
        onClick={() => {
          onDone?.();
          openSimulate();
        }}
        className="flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-[13px] font-medium text-ink-2 hover:bg-subtle hover:text-ink"
      >
        <UserPlus className="size-4 text-ink-3" aria-hidden />
        <span className="flex-1 text-left">Simulate a customer</span>
        <Kbd className="hidden lg:inline-flex">N</Kbd>
      </button>
      <button
        type="button"
        onClick={() => {
          onDone?.();
          openShortcuts();
        }}
        className="flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-[13px] font-medium text-ink-2 hover:bg-subtle hover:text-ink"
      >
        <Keyboard className="size-4 text-ink-3" aria-hidden />
        <span className="flex-1 text-left">Shortcuts</span>
        <Kbd className="hidden lg:inline-flex">?</Kbd>
      </button>
    </div>
  );
}

/** Static fallback used while the pathname is not known (prerender). */
export function SidebarShell({ userSlot }: { userSlot?: ReactNode }) {
  return <SidebarFrame active={null} userSlot={userSlot} />;
}

export function Sidebar({ userSlot }: { userSlot?: ReactNode }) {
  return <SidebarFrame active={usePathname()} userSlot={userSlot} />;
}

function SidebarFrame({ active, userSlot }: { active: string | null; userSlot?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {/* Phone / tablet: compact top bar with a drawer. */}
      <div className="sticky top-0 z-30 flex h-12 items-center justify-between border-b border-line bg-canvas/90 px-3 backdrop-blur lg:hidden">
        <Link href="/ops" aria-label="Queue">
          <Logo subtitle={false} />
        </Link>
        <button type="button" onClick={() => setOpen(true)} className="rounded-md p-2 text-ink-2 hover:bg-subtle" aria-label="Open menu">
          <Menu className="size-5" />
        </button>
      </div>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-black/30" onClick={() => setOpen(false)} />
          <div className="enter absolute inset-y-0 left-0 flex w-72 flex-col gap-5 border-r border-line bg-canvas p-3">
            <div className="flex items-center justify-between px-1">
              <Logo />
              <button type="button" onClick={() => setOpen(false)} className="rounded-md p-2 text-ink-2 hover:bg-subtle" aria-label="Close menu">
                <X className="size-5" />
              </button>
            </div>
            <NavLinks active={active} onNavigate={() => setOpen(false)} />
            <Actions onDone={() => setOpen(false)} />
            <div className="mt-auto space-y-3">
              <ThemeToggle />
              {userSlot}
            </div>
          </div>
        </div>
      )}
      <aside className="sticky top-0 hidden h-dvh w-[216px] shrink-0 flex-col gap-6 border-r border-line bg-canvas px-2.5 py-3.5 lg:flex">
        <Link href="/ops" className="px-1.5" aria-label="Dellivery NDR Rescue, queue">
          <Logo />
        </Link>
        <NavLinks active={active} />
        <div className="border-t border-line pt-3">
          <Actions />
        </div>
        <div className="mt-auto space-y-3">
          <div className="flex items-center justify-between px-1.5">
            <span className="text-[11px] text-ink-3">Theme</span>
            <ThemeToggle />
          </div>
          {userSlot}
        </div>
      </aside>
    </>
  );
}
