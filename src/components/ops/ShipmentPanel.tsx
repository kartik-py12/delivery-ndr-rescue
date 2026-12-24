import clsx from "clsx";
import { Package, MapPin, Phone, IndianRupee, Clock3, Sparkles } from "lucide-react";
import {
  OUTCOME_LABELS,
  REASON_LABELS,
  STATUS_LABELS,
  displayName,
  formatDateTime,
  formatDay,
  formatDuration,
  formatInr,
  label,
  outcomeTone,
  statusTone,
} from "@/lib/ops/format";
import type { ConversationDetail, TmsWriteRow } from "@/lib/ops/types";
import { Card, CardHeader, KeyValue, LangBadge, Pill } from "@/components/ui/primitives";
import { KeyLine } from "./Timeline";

export function ShipmentCard({ d }: { d: ConversationDetail }) {
  const s = d.shipment;
  const c = d.conversation;
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <Package className="size-4 text-zinc-400" /> Shipment
          </span>
        }
        action={<span className="font-mono text-xs text-zinc-500">{c.awb}</span>}
      />
      <div className="px-4 py-2">
        <dl className="divide-y divide-zinc-100">
          <KeyValue label="Brand">{c.brand}</KeyValue>
          <KeyValue label="Reason">
            <span className="font-medium">{label(REASON_LABELS, c.reason)}</span>
          </KeyValue>
          {s?.courierRemark && (
            <div className="py-2">
              <dt className="text-xs text-zinc-500">Courier remark</dt>
              <dd className="mt-1 rounded-md bg-zinc-50 px-2.5 py-1.5 text-[13px] italic text-zinc-700">“{s.courierRemark}”</dd>
            </div>
          )}
          <KeyValue label="Attempt">
            {s?.attemptNo ?? "—"}
            {s?.attemptedAt && <span className="text-zinc-500"> · {formatDateTime(s.attemptedAt)}</span>}
          </KeyValue>
          <KeyValue label="Payment">
            <span className="inline-flex items-center gap-1.5">
              {s?.paymentMode && <Pill tone={s.paymentMode === "COD" ? "neutral" : "violet"}>{s.paymentMode.replace(/_/g, " ")}</Pill>}
              <span className="font-semibold tabular-nums">{formatInr(s?.codAmount ?? null, 0)}</span>
            </span>
          </KeyValue>
          {s && s.items.length > 0 && (
            <KeyValue label="Items">
              {s.items.map((it, i) => (
                <span key={i} className="block">
                  {it.qty ?? 1} × {it.name ?? it.sku}
                </span>
              ))}
            </KeyValue>
          )}
          <KeyValue label="Customer">
            <span className="inline-flex items-center gap-1.5">
              {s?.customerFirstName ?? "Customer"} <LangBadge lang={c.language ?? s?.preferredLanguage} />
            </span>
          </KeyValue>
          <KeyValue label="Phone">
            <span className="inline-flex items-center gap-1 font-mono text-xs">
              <Phone className="size-3 text-zinc-400" /> {s?.maskedPhone ?? "—"}
            </span>
          </KeyValue>
          {s?.address && (
            <div className="py-2">
              <dt className="flex items-center gap-1 text-xs text-zinc-500">
                <MapPin className="size-3" /> Delivery address
              </dt>
              <dd className="mt-1 text-[13px] leading-relaxed text-zinc-800">
                {s.address.line1}
                {s.address.landmark && <span className="block text-zinc-500">Near {s.address.landmark}</span>}
                <span className="block">
                  {s.address.city} <span className="font-mono">{s.address.pincode}</span>
                </span>
              </dd>
            </div>
          )}
          {s?.tmsStatus && (
            <KeyValue label="TMS status">
              <span className="font-mono text-xs">{s.tmsStatus}</span>
            </KeyValue>
          )}
        </dl>
      </div>
    </Card>
  );
}

function outcomeDetail(outcome: string | null, writes: TmsWriteRow[]): [string, string][] {
  const w = [...writes].reverse().find((x) => x.status === "succeeded");
  if (!w) return [];
  const p = w.payload as Record<string, unknown>;
  const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
  switch (w.action) {
    case "reattempt":
      return [
        ["New attempt", p.date ? formatDay(`${str(p.date)}T12:00:00+05:30`) : "—"],
        ["Slot", str(p.slot)],
      ];
    case "address":
      return [
        ["Address", str(p.line1)],
        ["Landmark", str(p.landmark)],
        ["Pincode", `${str(p.city)} ${str(p.pincode)}`.trim()],
      ];
    case "payment_mode":
      return [["Mode", str(p.mode) || "prepaid"], ["Payment link", "sent by TMS"]];
    case "rto":
      return [["Return reason", str(p.reason).replace(/_/g, " ")]];
    default:
      return outcome ? Object.entries(p).map(([k, v]) => [k, str(v)]) : [];
  }
}

export function OutcomeCard({ d }: { d: ConversationDetail }) {
  const c = d.conversation;
  const detail = outcomeDetail(c.outcome, d.tmsWrites).filter(([, v]) => v);
  const resolveSec = c.resolvedAt ? (Date.parse(c.resolvedAt) - Date.parse(c.startedAt)) / 1000 : null;
  const firstReplySec = c.firstReplyAt ? (Date.parse(c.firstReplyAt) - Date.parse(c.startedAt)) / 1000 : null;
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <Sparkles className="size-4 text-zinc-400" /> Outcome
          </span>
        }
        action={
          <Pill tone={statusTone(c.status)} dot>
            {label(STATUS_LABELS, c.status)}
          </Pill>
        }
      />
      <div className="space-y-3 px-4 py-3">
        <div className={clsx("rounded-lg px-3 py-2.5", c.outcome ? (outcomeTone(c.outcome) === "emerald" ? "bg-emerald-50" : outcomeTone(c.outcome) === "rose" ? "bg-rose-50" : "bg-zinc-50") : "bg-zinc-50")}>
          <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">Structured outcome</p>
          <p className={clsx("mt-0.5 text-[15px] font-semibold", c.outcome ? "text-zinc-900" : "text-zinc-400")}>{c.outcome ? label(OUTCOME_LABELS, c.outcome) : "Not resolved yet"}</p>
          {detail.length > 0 && (
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
              {detail.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-zinc-500">{k}</dt>
                  <dd className="text-zinc-900">{v}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        {c.handoffReason && (
          <div className="rounded-lg bg-amber-50 px-3 py-2 text-[12px] text-amber-900 ring-1 ring-inset ring-amber-200">
            <span className="font-medium">Hand-off reason:</span> {c.handoffReason.replace(/_/g, " ")}
          </div>
        )}
        <dl className="divide-y divide-zinc-100">
          <KeyValue label="Started">{formatDateTime(c.startedAt)}</KeyValue>
          <KeyValue label="First reply">
            {c.firstReplyAt ? (
              <>
                {formatDuration(firstReplySec)} <span className="text-zinc-400">after first message</span>
              </>
            ) : (
              <span className="text-zinc-400">waiting</span>
            )}
          </KeyValue>
          <KeyValue label="Time to resolve">
            <span className="inline-flex items-center gap-1">
              <Clock3 className="size-3 text-zinc-400" />
              {resolveSec !== null ? formatDuration(resolveSec) : <span className="text-zinc-400">open</span>}
            </span>
          </KeyValue>
          {c.reminderSentAt && <KeyValue label="Reminder sent">{formatDateTime(c.reminderSentAt)}</KeyValue>}
          {c.takeoverBy && <KeyValue label="Owner">{displayName(c.takeoverBy)} (desk)</KeyValue>}
          <KeyValue label="AI cost">
            <span className="inline-flex items-center gap-1 tabular-nums">
              <IndianRupee className="size-3 text-zinc-400" />
              {d.llm.costInr.toFixed(3)} <span className="text-zinc-400">· {d.llm.calls} LLM call{d.llm.calls === 1 ? "" : "s"}</span>
            </span>
          </KeyValue>
          <KeyValue label="Source">
            <span className="uppercase tracking-wide text-zinc-600">{c.source}</span>
          </KeyValue>
        </dl>
      </div>
    </Card>
  );
}

export function TmsLedger({ writes }: { writes: TmsWriteRow[] }) {
  if (!writes.length) return <p className="py-6 text-center text-sm text-zinc-400">No TMS writes for this shipment yet.</p>;
  return (
    <ul className="divide-y divide-zinc-100">
      {writes.map((w) => (
        <li key={w.idempotencyKey} className="py-2.5">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-medium capitalize text-zinc-900">{w.action.replace(/_/g, " ")}</span>
            <Pill tone={w.status === "succeeded" ? "emerald" : w.status === "failed" ? "rose" : "amber"} dot>
              {w.status}
            </Pill>
            <span className="ml-auto text-[11px] tabular-nums text-zinc-500">
              {w.attempts} attempt{w.attempts === 1 ? "" : "s"}
              {w.lastHttpStatus !== null && <span className="ml-1.5 font-mono">HTTP {w.lastHttpStatus}</span>}
            </span>
          </div>
          <div className="mt-1 flex items-center justify-between gap-2">
            <KeyLine k={w.idempotencyKey} />
            <span className="shrink-0 text-[11px] text-zinc-400">{formatDateTime(w.updatedAt)}</span>
          </div>
          {w.lastError && <p className="mt-1 text-[11px] text-rose-600">{w.lastError}</p>}
          {Object.keys(w.payload).length > 0 && (
            <details className="mt-1 text-[11px]">
              <summary className="cursor-pointer text-zinc-500 hover:text-zinc-800">Payload</summary>
              <pre className="mt-1 overflow-x-auto rounded-md bg-zinc-950 p-2 font-mono text-[10px] leading-relaxed text-zinc-100">{JSON.stringify(w.payload, null, 2)}</pre>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}
