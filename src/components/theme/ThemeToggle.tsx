"use client";

import { useSyncExternalStore } from "react";
import clsx from "clsx";
import { Monitor, Moon, Sun } from "lucide-react";
import { THEME_KEY } from "./theme-script";

type Choice = "light" | "dark" | "system";
const listeners = new Set<() => void>();

function read(): Choice {
  const v = typeof localStorage === "undefined" ? null : localStorage.getItem(THEME_KEY);
  return v === "light" || v === "dark" ? v : "system";
}

function apply(choice: Choice) {
  localStorage.setItem(THEME_KEY, choice);
  const dark = choice === "dark" || (choice === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
  listeners.forEach((l) => l());
}

export function setTheme(choice: Choice) {
  apply(choice);
}

/** Cycles light → dark → system; used by the keyboard shortcut. */
export function cycleTheme() {
  const order: Choice[] = ["light", "dark", "system"];
  apply(order[(order.indexOf(read()) + 1) % order.length]);
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

const OPTIONS: { value: Choice; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

export function ThemeToggle({ className }: { className?: string }) {
  // Server render has no storage; "system" is a safe placeholder until hydration.
  const choice = useSyncExternalStore(subscribe, read, () => "system" as Choice);
  return (
    <div role="radiogroup" aria-label="Colour theme" className={clsx("inline-flex rounded-md border border-line bg-subtle p-0.5", className)}>
      {OPTIONS.map(({ value, label, icon: Icon }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={choice === value}
          title={label}
          onClick={() => apply(value)}
          className={clsx(
            "flex size-6 items-center justify-center rounded-[5px] transition-colors",
            choice === value ? "bg-surface text-ink shadow-sm" : "text-ink-3 hover:text-ink",
          )}
        >
          <Icon className="size-3.5" aria-hidden />
          <span className="sr-only">{label}</span>
        </button>
      ))}
    </div>
  );
}
