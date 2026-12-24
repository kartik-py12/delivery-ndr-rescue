import type { TmsClient } from "./client";
import { TmsError, type NdrEvent } from "./types";

export interface PollResult {
  pages: number;
  events: number;
  duplicates: number;
  pageErrors: number;
  stoppedReason: "done" | "max_pages" | "deadline" | "error";
  lastError?: string;
}

/**
 * Walks the open-NDR feed (the source of truth; the webhook only speeds things up).
 * Every page goes through the client, so it shares the rate budget and retry policy.
 * A page that still fails after the client's retries is tried again a couple of times; the
 * poll stops cleanly (no throw) at maxPages, at the deadline, or when a page keeps failing,
 * and the next tick starts over. Events are deduped by ndr_id within one poll, because items
 * closing mid-walk shift the pages under us.
 */
export async function pollOpenNdrs(
  client: TmsClient,
  opts: {
    onNdr: (e: NdrEvent) => void | Promise<void>;
    maxPages?: number;
    perPage?: number;
    deadlineMs?: number;
    pageRetries?: number;
    status?: "open" | "closed";
    now?: () => number;
  },
): Promise<PollResult> {
  const now = opts.now ?? Date.now;
  const deadlineAt = now() + (opts.deadlineMs ?? 50_000);
  const maxPages = opts.maxPages ?? 10;
  const seen = new Set<string>();
  const res: PollResult = { pages: 0, events: 0, duplicates: 0, pageErrors: 0, stoppedReason: "done" };
  let page: number | null = 1;
  const visited = new Set<number>();

  while (page != null) {
    if (res.pages >= maxPages) return { ...res, stoppedReason: "max_pages" };
    if (visited.has(page)) break;
    visited.add(page);
    let got: Awaited<ReturnType<TmsClient["listNdr"]>> | null = null;
    for (let i = 0; i <= (opts.pageRetries ?? 2) && !got; i++) {
      const left = deadlineAt - now();
      if (left <= 0) return { ...res, stoppedReason: "deadline" };
      try {
        got = await client.listNdr({ status: opts.status ?? "open", page, perPage: opts.perPage, deadlineMs: left });
      } catch (e) {
        res.pageErrors++;
        res.lastError = e instanceof TmsError ? `${e.status} ${e.code}` : String(e);
        if (e instanceof TmsError && e.status < 500 && e.status !== 429) return { ...res, stoppedReason: "error" };
      }
    }
    if (!got) return { ...res, stoppedReason: now() >= deadlineAt ? "deadline" : "error" };
    res.pages++;
    for (const e of got.data ?? []) {
      if (seen.has(e.ndr_id)) {
        res.duplicates++;
        continue;
      }
      seen.add(e.ndr_id);
      res.events++;
      await opts.onNdr(e);
    }
    page = got.next_page ?? null;
  }
  return res;
}
