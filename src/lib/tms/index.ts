import { SANDBOX_BASE_URL, TmsClient, type TmsClientOptions } from "./client";
import { MemoryLedger, PgLedger, type WriteLedger } from "./ledger";
import { MemoryRateLimiter, PgRateLimiter, type RateLimiter } from "./rateLimiter";

export * from "./types";
export * from "./client";
export * from "./idempotency";
export * from "./rateLimiter";
export * from "./ledger";
export * from "./verify";
export * from "./resume";
export * from "./poller";

// Process-wide singletons: every client in this process must share one budget and one ledger,
// otherwise two clients for the same key would each think they have 25 req/min.
let memLimiter: MemoryRateLimiter | null = null;
let memLedger: MemoryLedger | null = null;
let pgLimiter: PgRateLimiter | null = null;
let pgLedger: PgLedger | null = null;

export function defaultLimiter(): RateLimiter {
  if (process.env.DATABASE_URL) return (pgLimiter ??= new PgRateLimiter());
  return (memLimiter ??= new MemoryRateLimiter());
}

export function defaultLedger(): WriteLedger {
  if (process.env.DATABASE_URL) return (pgLedger ??= new PgLedger());
  return (memLedger ??= new MemoryLedger());
}

// Tests (and the local demo) can route every client to the in-memory mock without a network.
let fetchOverride: TmsClientOptions["fetchImpl"] | undefined;
export function setTmsFetchOverride(f: TmsClientOptions["fetchImpl"] | undefined) {
  fetchOverride = f;
}

/** The client used by the app. Postgres-backed limiter + ledger when DATABASE_URL is set. */
export function createTmsClient(apiKey: string, opts: Partial<Omit<TmsClientOptions, "apiKey">> = {}): TmsClient {
  return new TmsClient({
    ...opts,
    fetchImpl: opts.fetchImpl ?? fetchOverride,
    baseUrl: opts.baseUrl ?? process.env.TMS_BASE_URL ?? SANDBOX_BASE_URL,
    limiter: opts.limiter ?? defaultLimiter(),
    ledger: opts.ledger ?? defaultLedger(),
    apiKey,
  });
}
