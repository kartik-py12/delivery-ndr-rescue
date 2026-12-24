/**
 * Deterministic time for tests and simulations.
 *
 * `sleep(ms)` registers a timer on a virtual timeline; `run(promise)` lets all pending work
 * settle, then jumps the clock to the earliest timer and fires it, until the promise settles.
 * Many concurrent operations interleave in virtual-time order, so a 10-minute rate-limited
 * simulation finishes in milliseconds and gives the same result every run.
 */
export class VirtualClock {
  private t: number;
  private seq = 0;
  private timers: { at: number; seq: number; resolve: () => void }[] = [];

  /**
   * @param realIoGraceMs when work is pending on real I/O (e.g. Postgres) and no virtual timer
   *   is due, wait up to this long in real time before calling it a deadlock. 0 for pure
   *   in-memory simulations.
   */
  constructor(start = Date.UTC(2026, 11, 24, 6, 30, 0), public realIoGraceMs = 0) {
    this.t = start;
  }

  now = (): number => this.t;

  sleep = (ms: number): Promise<void> =>
    new Promise<void>((resolve) => {
      this.timers.push({ at: this.t + Math.max(0, ms || 0), seq: this.seq++, resolve });
    });

  set(ms: number) {
    this.t = ms;
  }

  pendingTimers(): number {
    return this.timers.length;
  }

  async run<T>(p: Promise<T>, maxSteps = 2_000_000): Promise<T> {
    let settled = false;
    p.then(
      () => (settled = true),
      () => (settled = true),
    );
    for (let steps = 0; ; steps++) {
      // Several macrotask turns: Response bodies and pg-free mocks settle within these.
      for (let i = 0; i < 4 && !settled; i++) await new Promise<void>((r) => setImmediate(r));
      if (settled) return p;
      if (steps > maxSteps) throw new Error("VirtualClock: too many steps");
      let idx = -1;
      for (let i = 0; i < this.timers.length; i++) {
        const a = this.timers[i];
        const b = idx >= 0 ? this.timers[idx] : null;
        if (!b || a.at < b.at || (a.at === b.at && a.seq < b.seq)) idx = i;
      }
      if (idx < 0) {
        let waited = 0;
        while (!settled && waited < this.realIoGraceMs && this.timers.length === 0) {
          await new Promise<void>((r) => setTimeout(r, 2));
          waited += 2;
        }
        if (settled || this.timers.length > 0) continue;
        throw new Error("VirtualClock: promise is pending but no timers are scheduled (deadlock)");
      }
      const [next] = this.timers.splice(idx, 1);
      this.t = Math.max(this.t, next.at);
      next.resolve();
    }
  }
}

/** Small seeded PRNG (mulberry32): same seed, same sequence. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
