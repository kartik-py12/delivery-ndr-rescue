"use client";

import { useEffect, useRef } from "react";

/** Return false from a handler to leave the key to the browser (e.g. Enter on a focused button). */
export type HotkeyMap = Record<string, (e: KeyboardEvent) => void | boolean>;

/** True when the user is typing, so single-letter shortcuts must stay out of the way. */
export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || !!el.closest("[role=dialog] input, [role=dialog] textarea");
}

// The key pressed before the current one, shared by every hook instance, so "g r" (go to rules)
// never also fires a page's own "r". A capture listener updates it before any handler runs.
let prevKey: string | null = null;
let prevAt = 0;
let currKey: string | null = null;
let currAt = 0;
if (typeof window !== "undefined") {
  window.addEventListener(
    "keydown",
    (e) => {
      prevKey = currKey;
      prevAt = currAt;
      currKey = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      currAt = Date.now();
    },
    true,
  );
}
const SEQUENCE_PREFIXES = new Set(["g"]);

/**
 * Single keys ("j", "?", "Enter") and two-key sequences ("g q"). Handlers live in a ref, so the
 * listener is attached once and always sees the latest closures.
 */
export function useHotkeys(map: HotkeyMap, enabled = true) {
  const ref = useRef(map);
  useEffect(() => {
    ref.current = map;
  });
  useEffect(() => {
    if (!enabled) return;
    let prefix: string | null = null;
    let prefixAt = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;
      // Radix dialogs own the keyboard while open.
      if (document.querySelector("[role=dialog][data-state=open]") && e.key !== "Escape") return;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const shifted = e.key === "?" ? "?" : key;
      if (prefix && Date.now() - prefixAt < 900) {
        const seq = `${prefix} ${shifted}`;
        prefix = null;
        if (ref.current[seq]) {
          if (ref.current[seq](e) !== false) e.preventDefault();
          return;
        }
      }
      if (Object.keys(ref.current).some((k) => k.startsWith(`${shifted} `))) {
        prefix = shifted;
        prefixAt = Date.now();
        return;
      }
      // Second key of someone else's sequence (e.g. the "r" in "g r"): not ours.
      if (prevKey && SEQUENCE_PREFIXES.has(prevKey) && Date.now() - prevAt < 900) return;
      const h = ref.current[shifted];
      if (h && h(e) !== false) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}
