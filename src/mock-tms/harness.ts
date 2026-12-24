import { TmsClient, type TmsClientOptions } from "../lib/tms/client";
import { MemoryLedger } from "../lib/tms/ledger";
import { MemoryRateLimiter } from "../lib/tms/rateLimiter";
import type { TmsEvent } from "../lib/tms/types";
import { seededRandom, VirtualClock } from "./clock";
import { createMockFetch, createMockTms, loadSeedFile, type MockTmsOptions } from "./server";

/**
 * A complete, deterministic simulation: virtual clock + mock TMS + a real TmsClient wired to it.
 * Used by the tests and handy for demos ("what happens under 10% errors and 20% lost responses").
 */
export function createSim(
  o: {
    seedSize?: number;
    limit?: number;
    mock?: Partial<MockTmsOptions>;
    client?: Partial<TmsClientOptions>;
    apiKey?: string;
    start?: number;
    /** Set when the client talks to real I/O (Postgres ledger); see VirtualClock. */
    realIoGraceMs?: number;
  } = {},
) {
  const clock = new VirtualClock(o.start, o.realIoGraceMs ?? 0);
  const mock = createMockTms({
    seed: loadSeedFile().slice(0, o.seedSize ?? 50),
    now: clock.now,
    sleep: clock.sleep,
    rngSeed: 7,
    ...o.mock,
  });
  const tenant = mock.createTenant({ name: "sim", apiKey: o.apiKey ?? "sk_test_sim_0001", prefix: "T1" });
  const limiter = new MemoryRateLimiter({ limit: o.limit ?? 25, now: clock.now, sleep: clock.sleep });
  const ledger = new MemoryLedger(clock.now);
  const events: TmsEvent[] = [];
  const fetchImpl = createMockFetch(mock);
  const client = new TmsClient({
    baseUrl: "http://mock-tms.test",
    apiKey: tenant.apiKey,
    limiter,
    ledger,
    fetchImpl,
    now: clock.now,
    sleep: clock.sleep,
    random: seededRandom(99),
    onEvent: (e) => events.push(e),
    ...o.client,
  });
  return { clock, mock, tenant, limiter, ledger, client, events, fetchImpl, run: <T>(p: Promise<T>) => clock.run(p) };
}
