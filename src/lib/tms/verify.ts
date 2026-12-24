import type { Shipment, WriteAction } from "./types";

/**
 * Does the shipment, as read from the TMS, already reflect this write?
 * Used after an ambiguous failure (5xx / dropped connection / timeout) and when resuming a
 * write that a crashed instance left half-done: if the state is already there, the write
 * landed and must not be sent again under any circumstances.
 */
export function isApplied(action: WriteAction, shipment: Partial<Shipment> | null | undefined): boolean {
  if (!shipment) return false;
  switch (action.kind) {
    case "reattempt": {
      const na = shipment.next_attempt;
      return !!na && na.date === action.payload.date && na.slot === action.payload.slot;
    }
    case "address": {
      const a = shipment.address;
      return !!a && norm(a.pincode) === norm(action.payload.pincode) && norm(a.line1) === norm(action.payload.line1);
    }
    case "payment_mode":
      return typeof shipment.payment_mode === "string" && shipment.payment_mode.toUpperCase().startsWith("PREPAID");
    case "rto":
      return shipment.status === "RTO_CONFIRMED";
    case "opt_out":
      return shipment.opted_out === true;
    default:
      return false;
  }
}

function norm(s: unknown): string {
  return typeof s === "string" ? s.trim() : String(s ?? "");
}
