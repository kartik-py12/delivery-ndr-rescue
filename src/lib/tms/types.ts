// Shapes of the Dellivery TMS sandbox, as observed by probing the real API on 2026-12-24.
// The docs give no response schemas, so these are what the sandbox actually returns.

export type ReasonCode =
  | "CUSTOMER_NOT_REACHABLE"
  | "ADDRESS_ISSUE"
  | "FUTURE_DELIVERY_REQUESTED"
  | "CUSTOMER_REFUSED"
  | "COD_NOT_READY";

export type Slot = "morning" | "afternoon" | "evening";

export interface TmsAddress {
  line1: string;
  landmark?: string | null;
  city: string;
  pincode: string;
}

export interface NdrEvent {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: ReasonCode | string;
  courier_remark: string;
  attempt_no: number;
  attempted_at: string;
  payment_mode: string;
  cod_amount: number;
  customer: { name: string; phone: string; preferred_language: string | null };
  address: TmsAddress;
  items: { sku: string; name: string; qty: number }[];
  status?: "open" | "closed" | string;
}

export interface NdrPage {
  data: NdrEvent[];
  page: number;
  per_page: number;
  total: number;
  next_page: number | null;
}

export interface TimelineEntry {
  at: string;
  event: string; // DELIVERY_FAILED, REATTEMPT_SCHEDULED, PAYMENT_LINK_SENT, CUSTOMER_OPTED_OUT, ...
  detail: string;
}

export interface Shipment {
  awb: string;
  brand?: string;
  status: string; // NDR | REATTEMPT_SCHEDULED | RTO_CONFIRMED | ...
  payment_mode: string; // COD | PREPAID_PENDING
  cod_amount?: number;
  address: TmsAddress;
  next_attempt: { date: string; slot: Slot } | null;
  opted_out: boolean;
  payment_link?: string | null;
  timeline?: TimelineEntry[];
}

export interface PincodeCheck {
  pincode: string;
  valid: boolean;
  serviceable: boolean;
}

// The writes our agent can make. The payload is what we send to the TMS.
export type WriteAction =
  | { kind: "reattempt"; payload: { date: string; slot: Slot; note?: string } }
  | { kind: "address"; payload: { line1: string; landmark?: string | null; city: string; pincode: string } }
  | { kind: "payment_mode"; payload: { mode: "prepaid" } }
  | { kind: "rto"; payload: { reason: string } }
  | { kind: "opt_out"; payload: Record<string, never> };

export type WriteOutcome =
  | { ok: true; shipment: Shipment | null; replayed: boolean; verifiedByRead: boolean; attempts: number; idempotencyKey: string }
  | { ok: false; permanent: true; status: number; code: string; message: string; attempts: number; idempotencyKey: string }
  | { ok: false; permanent: false; code: "TMS_UNAVAILABLE"; message: string; attempts: number; idempotencyKey: string };

export class TmsError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public retryAfterSec?: number,
  ) {
    super(message);
  }
}

// ---- Added by the TMS client module (additive only). ----

/** One HTTP attempt against the TMS. Never carries the API key, phone numbers or addresses. */
export interface TmsCallEvent {
  type: "tms_call";
  method: string;
  path: string;
  status: number | "network_error" | "timeout";
  attempt: number;
  ms: number;
  idempotencyKey?: string;
  replayed?: boolean;
  verifiedByRead?: boolean;
  note?: string;
}

/** The end result of one logical write (after all retries), for the per-shipment timeline. */
export interface TmsWriteEvent {
  type: "tms_write";
  awb: string;
  action: WriteAction["kind"];
  idempotencyKey: string;
  result: "succeeded" | "cached" | "failed" | "blocked" | "unknown";
  code?: string;
  attempts: number;
  replayed?: boolean;
  verifiedByRead?: boolean;
}

export type TmsEvent = TmsCallEvent | TmsWriteEvent;
