"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

export type PollState = "live" | "syncing" | "offline";

/**
 * Polls a JSON endpoint while the tab is visible. Pauses in background tabs so an idle
 * console doesn't hammer the database, and refetches immediately when the tab returns.
 */
export function usePoll<T>(url: string | null, intervalMs: number, initial: T, onData?: (next: T, prev: T) => void) {
  const router = useRouter();
  const [data, setData] = useState<T>(initial);
  const [state, setState] = useState<PollState>("live");
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const urlRef = useRef(url);
  const seq = useRef(0);
  const dataRef = useRef(initial);
  const onDataRef = useRef(onData);
  useEffect(() => {
    urlRef.current = url;
    onDataRef.current = onData;
  });

  const refresh = useCallback(async () => {
    const target = urlRef.current;
    if (!target) return;
    const mine = ++seq.current;
    try {
      const res = await fetch(target, { cache: "no-store", headers: { accept: "application/json" } });
      if (res.status === 401) {
        router.replace(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const json = (await res.json()) as T;
      // A slower older response must not overwrite a newer one (e.g. after a filter change).
      if (mine !== seq.current) return;
      onDataRef.current?.(json, dataRef.current);
      dataRef.current = json;
      setData(json);
      setState("live");
      setUpdatedAt(Date.now());
    } catch {
      if (mine === seq.current) setState("offline");
    }
  }, [router]);

  useEffect(() => {
    if (!url) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer) clearInterval(timer);
      timer = setInterval(() => {
        if (document.visibilityState === "visible") void refresh();
      }, intervalMs);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    start();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [url, intervalMs, refresh]);

  // Refetch as soon as the URL changes (filters), without waiting for the next tick.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setState("syncing");
    void refresh();
  }, [url, refresh]);

  const replace = useCallback((next: T) => {
    dataRef.current = next;
    setData(next);
  }, []);

  return { data, setData: replace, state, updatedAt, refresh };
}
