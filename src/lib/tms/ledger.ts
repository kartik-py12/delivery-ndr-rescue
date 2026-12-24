import type { Pool } from "pg";
import { getPool as defaultGetPool } from "../db";
import type { Shipment, WriteAction } from "./types";

/**
 * The write ledger is our own record of every TMS write, keyed by its idempotency key.
 * It is what lets a retry (in this process, another instance, or the resume cron) know that a
 * write may already have landed, and it enforces "never double-book" before the TMS is called.
 *
 *   pending   - claimed, request may be in flight (or the instance died mid-request)
 *   unknown   - a request failed ambiguously (5xx / dropped / timeout): it MAY have landed
 *   succeeded - confirmed by a 2xx or by reading the shipment back
 *   failed    - the TMS refused it permanently (4xx); a new attempt may be claimed
 */
export type LedgerStatus = "pending" | "succeeded" | "failed" | "unknown";

export interface LedgerRow {
  idempotencyKey: string;
  tenantId: string;
  awb: string;
  kind: WriteAction["kind"];
  payload: WriteAction["payload"];
  status: LedgerStatus;
  attempts: number;
  lastHttpStatus: number | null;
  lastError: string | null;
  response: Shipment | null;
  createdAt: number;
  updatedAt: number;
}

export type NewLedgerRow = Pick<LedgerRow, "idempotencyKey" | "tenantId" | "awb" | "kind" | "payload">;

export interface WriteLedger {
  get(key: string): Promise<LedgerRow | null>;
  /** Inserts a pending row; an existing failed row goes back to pending; other states are kept. */
  upsertPending(row: NewLedgerRow): Promise<void>;
  /**
   * Atomic policy check + upsertPending. Returns the row that blocks this write, or null when
   * the write was claimed. Blocking rows: a succeeded rto/opt_out on the shipment (it is closed),
   * or, for a reattempt, another reattempt with a different key that is not failed.
   */
  claim(row: NewLedgerRow): Promise<LedgerRow | null>;
  markSucceeded(key: string, response: Shipment | null, httpStatus: number): Promise<void>;
  markFailed(key: string, httpStatus: number, code: string): Promise<void>;
  markUnknown(key: string, error: string): Promise<void>;
  incrementAttempts(key: string): Promise<void>;
  listByAwb(tenantId: string, awb: string): Promise<LedgerRow[]>;
  /** Rows still pending/unknown, oldest first; `updatedBefore` skips rows touched recently (likely in flight). */
  listUnresolved(limit: number, updatedBefore?: number): Promise<LedgerRow[]>;
}

function blocks(existing: LedgerRow, row: NewLedgerRow): boolean {
  if (existing.idempotencyKey === row.idempotencyKey) return false;
  if (existing.tenantId !== row.tenantId || existing.awb !== row.awb) return false;
  // An opt-out is a consent record, never blocked: STOP after a confirmed return must still reach the TMS.
  if (row.kind === "opt_out") return false;
  if ((existing.kind === "rto" || existing.kind === "opt_out") && existing.status === "succeeded") return true;
  return row.kind === "reattempt" && existing.kind === "reattempt" && existing.status !== "failed";
}

export class MemoryLedger implements WriteLedger {
  private rows = new Map<string, LedgerRow>();
  constructor(private now: () => number = Date.now) {}

  async get(key: string) {
    const r = this.rows.get(key);
    return r ? { ...r } : null;
  }

  async upsertPending(row: NewLedgerRow) {
    const r = this.rows.get(row.idempotencyKey);
    const t = this.now();
    if (!r) {
      this.rows.set(row.idempotencyKey, {
        ...row,
        status: "pending",
        attempts: 0,
        lastHttpStatus: null,
        lastError: null,
        response: null,
        createdAt: t,
        updatedAt: t,
      });
    } else if (r.status === "failed") {
      r.status = "pending";
      r.updatedAt = t;
    }
  }

  // No await between the check and the insert: atomic within the process.
  async claim(row: NewLedgerRow) {
    for (const r of this.rows.values()) if (blocks(r, row)) return { ...r };
    await this.upsertPending(row);
    return null;
  }

  private patch(key: string, p: Partial<LedgerRow>) {
    const r = this.rows.get(key);
    if (r) Object.assign(r, p, { updatedAt: this.now() });
  }

  async markSucceeded(key: string, response: Shipment | null, httpStatus: number) {
    this.patch(key, { status: "succeeded", response, lastHttpStatus: httpStatus, lastError: null });
  }
  async markFailed(key: string, httpStatus: number, code: string) {
    this.patch(key, { status: "failed", lastHttpStatus: httpStatus, lastError: code });
  }
  async markUnknown(key: string, error: string) {
    const r = this.rows.get(key);
    if (r && r.status !== "succeeded") this.patch(key, { status: "unknown", lastError: error });
  }
  async incrementAttempts(key: string) {
    const r = this.rows.get(key);
    if (r) this.patch(key, { attempts: r.attempts + 1 });
  }
  async listByAwb(tenantId: string, awb: string) {
    return [...this.rows.values()]
      .filter((r) => r.tenantId === tenantId && r.awb === awb)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((r) => ({ ...r }));
  }
  async listUnresolved(limit: number, updatedBefore?: number) {
    return [...this.rows.values()]
      .filter((r) => (r.status === "pending" || r.status === "unknown") && (updatedBefore == null || r.updatedAt < updatedBefore))
      .sort((a, b) => a.updatedAt - b.updatedAt)
      .slice(0, limit)
      .map((r) => ({ ...r }));
  }
}

interface DbRow {
  idempotency_key: string;
  tms_key_id: string;
  awb: string;
  action: string;
  payload: WriteAction["payload"];
  status: LedgerStatus;
  attempts: number;
  last_http_status: number | null;
  last_error: string | null;
  response: Shipment | null;
  created_ms: string;
  updated_ms: string;
}

const COLS = `idempotency_key, tms_key_id, awb, action, payload, status, attempts, last_http_status, last_error, response,
  (extract(epoch from created_at) * 1000)::bigint AS created_ms, (extract(epoch from updated_at) * 1000)::bigint AS updated_ms`;

function fromDb(r: DbRow): LedgerRow {
  return {
    idempotencyKey: r.idempotency_key,
    tenantId: r.tms_key_id,
    awb: r.awb,
    kind: r.action as WriteAction["kind"],
    payload: r.payload,
    status: r.status,
    attempts: r.attempts,
    lastHttpStatus: r.last_http_status,
    lastError: r.last_error,
    response: r.response,
    createdAt: Number(r.created_ms),
    updatedAt: Number(r.updated_ms),
  };
}

/** Ledger in table tms_writes, shared by all instances. Requires migration 002 for the reattempt guard. */
export class PgLedger implements WriteLedger {
  private pool: Pool | null;
  constructor(private opts: { pool?: Pool; getPool?: () => Pool } = {}) {
    this.pool = opts.pool ?? null;
  }
  private p(): Pool {
    return this.pool ?? (this.pool = (this.opts.getPool ?? defaultGetPool)());
  }

  async get(key: string) {
    const { rows } = await this.p().query<DbRow>(`SELECT ${COLS} FROM tms_writes WHERE idempotency_key = $1`, [key]);
    return rows[0] ? fromDb(rows[0]) : null;
  }

  async upsertPending(row: NewLedgerRow) {
    await this.p().query(
      `INSERT INTO tms_writes (idempotency_key, tms_key_id, awb, action, payload, status)
       VALUES ($1, $2, $3, $4, $5, 'pending')
       ON CONFLICT (idempotency_key) DO UPDATE
         SET status = 'pending', updated_at = now()
         WHERE tms_writes.status = 'failed'`,
      [row.idempotencyKey, row.tenantId, row.awb, row.kind, JSON.stringify(row.payload)],
    );
  }

  async claim(row: NewLedgerRow) {
    // A succeeded rto/opt_out closes the shipment. (Not covered by an index: the conversation
    // layer never races an RTO against a reschedule; the reattempt race below is the costly one.)
    const closed = await this.p().query<DbRow>(
      `SELECT ${COLS} FROM tms_writes
        WHERE tms_key_id = $1 AND awb = $2 AND action IN ('rto', 'opt_out') AND status = 'succeeded'
          AND idempotency_key <> $3
        LIMIT 1`,
      [row.tenantId, row.awb, row.idempotencyKey],
    );
    if (closed.rows[0] && row.kind !== "opt_out") return fromDb(closed.rows[0]);
    try {
      await this.upsertPending(row);
      return null;
    } catch (e) {
      // The partial unique index tms_writes_one_reattempt_uq refused a second live reattempt.
      if ((e as { code?: string; constraint?: string }).code === "23505" && row.kind === "reattempt") {
        const other = await this.p().query<DbRow>(
          `SELECT ${COLS} FROM tms_writes
            WHERE tms_key_id = $1 AND awb = $2 AND action = 'reattempt' AND status <> 'failed' AND idempotency_key <> $3
            LIMIT 1`,
          [row.tenantId, row.awb, row.idempotencyKey],
        );
        if (other.rows[0]) return fromDb(other.rows[0]);
      }
      throw e;
    }
  }

  async markSucceeded(key: string, response: Shipment | null, httpStatus: number) {
    await this.p().query(
      `UPDATE tms_writes SET status = 'succeeded', response = $2, last_http_status = $3, last_error = NULL, updated_at = now()
        WHERE idempotency_key = $1`,
      [key, response ? JSON.stringify(response) : null, httpStatus],
    );
  }
  async markFailed(key: string, httpStatus: number, code: string) {
    await this.p().query(
      `UPDATE tms_writes SET status = 'failed', last_http_status = $2, last_error = $3, updated_at = now() WHERE idempotency_key = $1`,
      [key, httpStatus, code],
    );
  }
  async markUnknown(key: string, error: string) {
    await this.p().query(
      `UPDATE tms_writes SET status = 'unknown', last_error = $2, updated_at = now()
        WHERE idempotency_key = $1 AND status <> 'succeeded'`,
      [key, error],
    );
  }
  async incrementAttempts(key: string) {
    await this.p().query(`UPDATE tms_writes SET attempts = attempts + 1, updated_at = now() WHERE idempotency_key = $1`, [key]);
  }
  async listByAwb(tenantId: string, awb: string) {
    const { rows } = await this.p().query<DbRow>(
      `SELECT ${COLS} FROM tms_writes WHERE tms_key_id = $1 AND awb = $2 ORDER BY created_at, idempotency_key`,
      [tenantId, awb],
    );
    return rows.map(fromDb);
  }
  async listUnresolved(limit: number, updatedBefore?: number) {
    const { rows } = await this.p().query<DbRow>(
      `SELECT ${COLS} FROM tms_writes
        WHERE status IN ('pending', 'unknown')
          AND ($2::double precision IS NULL OR updated_at < to_timestamp($2::double precision / 1000))
        ORDER BY updated_at LIMIT $1`,
      [limit, updatedBefore ?? null],
    );
    return rows.map(fromDb);
  }
}
