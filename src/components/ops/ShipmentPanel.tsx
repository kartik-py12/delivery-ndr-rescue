import clsx from "clsx";
import { MapPin, Phone, ShieldCheck } from "lucide-react";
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
import { KeyValue, LangBadge, Pill } from "@/components/ui/primitives";
import { KeyLine } from "./Timeline";

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-3.5 last:border-0">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <h3 className="text-[12px] font-semibold text-ink-2">{title}</h3>
        {action}
      </div>
      {children}
    </section>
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
    case "address_update":
      // The street line is customer PII; the desk sees landmark, city and pincode.
      return [
        ["Landmark", str(p.landmark) || "none given"],
        ["City · pincode", `${str(p.city)} ${str(p.pincode)}`.trim()],
      ];
    case "payment_mode":
      return [
        ["Mode", str(p.mode) || "prepaid"],
        ["Payment link", "sent by the TMS"],
      ];
    case "rto":
      return [["Return reason", str(p.reason).replace(/_/g, " ")]];
    default:
      return outcome ? Object.entries(p).slice(0, 4).map(([k, v]) => [k, str(v)]) : [];
  }
}

export function OutcomeSection({ d }: { d: ConversationDetail }) {
  const c = d.conversation;
  const detail = outcomeDetail(c.outcome, d.tmsWrites).filter(([, v]) => v);
  const resolveSec = c.resolvedAt ? (Date.parse(c.resolvedAt) - Date.parse(c.startedAt)) / 1000 : null;
  const tone = outcomeTone(c.outcome);
  return (
    <Section
      title="Outcome"
      action={
        <Pill tone={statusTone(c.status)} dot>
          {label(STATUS_LABELS, c.status)}
        </Pill>
      }
    >
      <div className={clsx("rounded-md px-3 py-2.5", tone === "ok" ? "bg-ok-soft" : tone === "bad" ? "bg-bad-soft" : tone === "warn" ? "bg-warn-soft" : "bg-subtle")}>
        <p className={clsx("text-[14px] font-semibold", c.outcome ? "text-ink" : "text-ink-3")}>{c.outcome ? label(OUTCOME_LABELS, c.outcome) : "Not resolved yet"}</p>
        {detail.length > 0 && (
          <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[12px]">
            {detail.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-ink-3">{k}</dt>
                <dd className="text-ink">{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      {c.handoffReason && (
        <p className="mt-2 rounded-md bg-warn-soft px-3 py-2 text-[12px] text-warn-text">
          <span className="font-medium">Hand-off reason:</span> {c.handoffReason.replace(/_/g, " ")}
        </p>
      )}
      <dl className="mt-2 divide-y divide-line">
        <KeyValue label="Started">{formatDateTime(c.startedAt)} IST</KeyValue>
        <KeyValue label="Time to resolve">{resolveSec !== null ? formatDuration(resolveSec) : <span className="text-ink-3">open</span>}</KeyValue>
        {c.reminderSentAt && <KeyValue label="Reminder sent">{formatDateTime(c.reminderSentAt)}</KeyValue>}
        {c.takeoverBy && <KeyValue label="Owner">{displayName(c.takeoverBy)} (desk)</KeyValue>}
        <KeyValue label="AI cost" mono>
          {formatInr(d.llm.costInr, 3)} · {d.llm.calls} model call{d.llm.calls === 1 ? "" : "s"}
        </KeyValue>
        <KeyValue label="Source">
          <span className="text-ink-2">{c.source}</span>
        </KeyValue>
      </dl>
    </Section>
  );
}

export function ShipmentSection({ d }: { d: ConversationDetail }) {
  const s = d.shipment;
  const c = d.conversation;
  return (
    <Section title="Shipment" action={<span className="num font-mono text-[11px] text-ink-3">{c.awb}</span>}>
      <dl className="divide-y divide-line">
        <KeyValue label="Brand">{c.brand}</KeyValue>
        <KeyValue label="Reason">{label(REASON_LABELS, c.reason)}</KeyValue>
        {s?.courierRemark && (
          <div className="py-2">
            <dt className="text-xs text-ink-3">Courier remark</dt>
            <dd className="mt-1 rounded-md bg-subtle px-2.5 py-1.5 text-[12.5px] text-ink-2">“{s.courierRemark}”</dd>
          </div>
        )}
        <KeyValue label="Attempt">
          {s?.attemptNo ?? "—"}
          {s?.attemptedAt && <span className="text-ink-3"> · {formatDateTime(s.attemptedAt)}</span>}
        </KeyValue>
        <KeyValue label="Payment">
          <span className="inline-flex items-center gap-1.5">
            {s?.paymentMode && <span className="text-ink-3">{s.paymentMode.replace(/_/g, " ")}</span>}
            <span className="num font-semibold">{formatInr(s?.codAmount ?? null, 0)}</span>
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
          <span className="num inline-flex items-center gap-1 font-mono text-xs" title="Masked: the desk never sees the full number">
            <Phone className="size-3 text-ink-3" aria-hidden /> {s?.maskedPhone ?? "—"}
          </span>
        </KeyValue>
        {s?.address && (
          <div className="py-2">
            <dt className="flex items-center gap-1 text-xs text-ink-3">
              <MapPin className="size-3" aria-hidden /> Delivery area
            </dt>
            <dd className="mt-1 text-[12.5px] leading-relaxed text-ink">
              {s.address.landmark && <span className="block text-ink-2">{/^near\b/i.test(s.address.landmark) ? s.address.landmark : `Near ${s.address.landmark}`}</span>}
              <span className="block">
                {s.address.city} <span className="num font-mono">{s.address.pincode}</span>
              </span>
            </dd>
          </div>
        )}
        {s?.tmsStatus && (
          <KeyValue label="TMS status" mono>
            {s.tmsStatus}
          </KeyValue>
        )}
      </dl>
      <p className="mt-2 flex items-center gap-1.5 text-[11px] text-ink-3">
        <ShieldCheck className="size-3" aria-hidden /> Name, phone and street are masked for the desk and the model.
      </p>
    </Section>
  );
}

export function LedgerSection({ writes }: { writes: TmsWriteRow[] }) {
  return (
    <Section title="TMS writes ledger" action={<span className="text-[11px] text-ink-3">one row per Idempotency-Key</span>}>
      {!writes.length ? (
        <p className="py-3 text-[12.5px] text-ink-3">No TMS writes for this shipment yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {writes.map((w) => (
            <li key={w.idempotencyKey} className="py-2">
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-medium text-ink">{w.action.replace(/_/g, " ")}</span>
                <Pill tone={w.status === "succeeded" ? "ok" : w.status === "failed" ? "bad" : "warn"} dot>
                  {w.status}
                </Pill>
                <span className="num ml-auto text-[11px] text-ink-3">
                  {w.attempts} attempt{w.attempts === 1 ? "" : "s"}
                  {w.lastHttpStatus !== null && <span className="ml-1.5 font-mono">HTTP {w.lastHttpStatus}</span>}
                </span>
              </div>
              <div className="mt-0.5 flex items-center justify-between gap-2">
                <KeyLine k={w.idempotencyKey} />
                <span className="num shrink-0 text-[11px] text-ink-3">{formatDateTime(w.updatedAt)}</span>
              </div>
              {w.lastError && <p className="mt-1 text-[11px] text-bad-text">{w.lastError}</p>}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
