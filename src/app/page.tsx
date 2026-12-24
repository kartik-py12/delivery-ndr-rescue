import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import {
  ArrowRight,
  Bot,
  Database,
  Languages,
  LayoutDashboard,
  MessageCircle,
  PackageX,
  Ban,
  ShieldCheck,
  CheckCheck,
  Repeat,
  EyeOff,
} from "lucide-react";
import { Logo } from "@/components/brand/Logo";
import { DemoStart } from "@/components/landing/DemoStart";
import { publicStats } from "@/lib/ops/queries";
import { formatNumber, formatPct } from "@/lib/ops/format";

const FLOW = [
  { icon: PackageX, title: "NDR feed", text: "Polls the TMS feed (webhook as a fast path), deduped by NDR id." },
  { icon: Bot, title: "Agent", text: "Rules first, a masked-text LLM only when needed. Confirms before acting." },
  { icon: MessageCircle, title: "Chat", text: "WhatsApp-style chat in English, Hindi, Hinglish or Tamil." },
  { icon: Database, title: "TMS write-back", text: "Idempotent writes, retries with backoff, verify-by-read." },
  { icon: LayoutDashboard, title: "Ops console", text: "Live queue, takeover, timeline and pilot metrics." },
];

const REASONS = [
  ["Customer not reachable", "38%", "New delivery slot", "reattempt"],
  ["Address issue", "23%", "Corrected address, landmark, checked pincode", "address"],
  ["Future delivery requested", "14%", "Slot within 3 days, no Sundays", "reattempt"],
  ["Customer refused", "13%", "One gentle check, then a clean return", "rto"],
  ["COD not ready", "12%", "Switch to prepaid; TMS sends the link", "payment-mode"],
];

const GUARDRAILS = [
  { icon: CheckCheck, title: "Reads back every change", text: "Names, dates, addresses and amounts get a “yes” before any write." },
  { icon: Ban, title: "No promises", text: "Never offers refunds, discounts or free delivery in a brand's name." },
  { icon: Repeat, title: "Zero double re-attempts", text: "One Idempotency-Key per change; ambiguous writes are verified by reading back." },
  { icon: EyeOff, title: "PII stays masked", text: "The desk sees first name and 98•••••521; the LLM never sees raw PII." },
  { icon: ShieldCheck, title: "STOP means stop", text: "Opt-outs are stored by hashed phone and sent to the TMS." },
  { icon: Languages, title: "Human-feeling, never human-claiming", text: "Says it's an automated assistant, and a person can take over." },
];

export default function Home() {
  return (
    <div className="min-h-dvh bg-white">
      <header className="sticky top-0 z-30 border-b border-zinc-100 bg-white/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5">
          <Logo />
          <nav className="flex items-center gap-1 text-sm">
            <a href="#how" className="hidden rounded-lg px-3 py-2 text-zinc-600 hover:text-zinc-900 sm:block">
              How it works
            </a>
            <a href="#try" className="hidden rounded-lg px-3 py-2 text-zinc-600 hover:text-zinc-900 sm:block">
              Try it
            </a>
            <Link href="/ops" className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 font-medium text-white hover:bg-zinc-800">
              Ops console <ArrowRight className="size-3.5" />
            </Link>
          </nav>
        </div>
      </header>

      <section id="try" className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(50%_60%_at_15%_0%,rgba(16,185,129,0.10),transparent),radial-gradient(40%_50%_at_100%_20%,rgba(56,189,248,0.08),transparent)]" />
        <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-5 py-14 lg:grid-cols-[1.1fr_1fr] lg:py-20">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
              <span className="size-1.5 rounded-full bg-emerald-500" /> NDR rescue pilot for COD shipments
            </span>
            <h1 className="mt-5 text-4xl font-semibold leading-[1.1] tracking-tight text-zinc-900 sm:text-5xl">
              Rescue failed COD deliveries <span className="text-emerald-600">before they turn into returns.</span>
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-zinc-600">
              When a courier can&apos;t deliver, our agent chats with the customer in <strong className="font-medium text-zinc-900">English, Hindi, Hinglish or Tamil</strong>, fixes it in two
              or three messages — a new slot, a corrected address, a switch to prepaid, or a clean return — and writes the outcome straight back to the Dellivery TMS.
            </p>
            <div className="mt-6 flex flex-wrap gap-2 text-[13px]">
              {["नमस्ते, कल शाम ठीक है?", "Kal subah aa jao", "நாளை மாலை வாருங்கள்", "Deliver on Saturday"].map((t) => (
                <span key={t} className="indic rounded-full bg-zinc-100 px-3 py-1 text-zinc-700">
                  {t}
                </span>
              ))}
            </div>
            <Suspense fallback={<StatsSkeleton />}>
              <LiveStats />
            </Suspense>
          </div>
          <DemoStart />
        </div>
      </section>

      <section id="how" className="border-y border-zinc-100 bg-zinc-50/70">
        <div className="mx-auto max-w-6xl px-5 py-16">
          <h2 className="text-2xl font-semibold tracking-tight">How it works</h2>
          <p className="mt-2 max-w-2xl text-zinc-600">From a failed doorstep attempt to a confirmed fix in the TMS, with a person one click away.</p>
          <ol className="mt-8 grid gap-3 md:grid-cols-5">
            {FLOW.map((s, i) => (
              <li key={s.title} className="relative rounded-xl border border-zinc-200 bg-white p-4">
                <div className="flex items-center gap-2">
                  <span className="flex size-8 items-center justify-center rounded-lg bg-zinc-900 text-white">
                    <s.icon className="size-4" />
                  </span>
                  <span className="text-[11px] font-semibold text-zinc-400">0{i + 1}</span>
                </div>
                <p className="mt-3 text-sm font-semibold text-zinc-900">{s.title}</p>
                <p className="mt-1 text-[13px] leading-relaxed text-zinc-500">{s.text}</p>
                {i < FLOW.length - 1 && (
                  <ArrowRight className="absolute -right-3 top-1/2 z-10 hidden size-5 -translate-y-1/2 rounded-full bg-zinc-50 p-0.5 text-zinc-400 md:block" aria-hidden />
                )}
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 py-16">
        <div className="grid gap-10 lg:grid-cols-2">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">Five reasons, five fixes</h2>
            <p className="mt-2 text-zinc-600">Share of 2,000 real NDR events, the fix the agent offers, and the TMS write it makes.</p>
            <div className="mt-6 overflow-hidden rounded-xl border border-zinc-200">
              <table className="w-full text-left text-sm">
                <tbody className="divide-y divide-zinc-100">
                  {REASONS.map(([reason, share, fix, write]) => (
                    <tr key={reason}>
                      <td className="px-4 py-3">
                        <p className="font-medium text-zinc-900">{reason}</p>
                        <p className="text-[13px] text-zinc-500">{fix}</p>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-zinc-500">{share}</td>
                      <td className="px-4 py-3 text-right">
                        <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-xs text-zinc-700">{write}</code>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">Built-in guardrails</h2>
            <p className="mt-2 text-zinc-600">Safe for customers, brands and a legacy TMS that allows 30 requests a minute.</p>
            <ul className="mt-6 grid gap-3 sm:grid-cols-2">
              {GUARDRAILS.map((g) => (
                <li key={g.title} className="rounded-xl border border-zinc-200 p-4">
                  <g.icon className="size-4 text-emerald-600" />
                  <p className="mt-2 text-sm font-semibold text-zinc-900">{g.title}</p>
                  <p className="mt-1 text-[13px] leading-relaxed text-zinc-500">{g.text}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 pb-16">
        <div className="flex flex-col items-start justify-between gap-6 rounded-2xl bg-zinc-950 p-8 text-white sm:flex-row sm:items-center">
          <div>
            <h2 className="text-xl font-semibold">See the NDR desk&apos;s view</h2>
            <p className="mt-1 text-sm text-zinc-400">Live queue, full conversation, one-click takeover, per-shipment timeline and ₹ cost per rescue.</p>
            <p className="mt-3 font-mono text-xs text-zinc-400">Test logins: ritu / ritu-demo · fatima / fatima-demo</p>
          </div>
          <Link href="/ops" className="inline-flex h-11 shrink-0 items-center gap-2 rounded-lg bg-white px-5 text-sm font-semibold text-zinc-900 hover:bg-zinc-100">
            Open the ops console <ArrowRight className="size-4" />
          </Link>
        </div>
      </section>

      <footer className="border-t border-zinc-100">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-6 text-xs text-zinc-500">
          <Logo subtitle={false} />
          <p>Pilot build · chats are handled by an automated assistant and recorded.</p>
        </div>
      </footer>
    </div>
  );
}

async function LiveStats() {
  await connection();
  let s: Awaited<ReturnType<typeof publicStats>>;
  try {
    s = await publicStats();
  } catch {
    return null; // the landing page must render even without a database
  }
  if (!s.contacted) return null;
  return (
    <dl className="mt-8 grid max-w-md grid-cols-3 gap-3">
      {[
        ["Customers contacted", formatNumber(s.contacted)],
        ["Shipments rescued", formatNumber(s.rescued)],
        ["Rescued", formatPct(s.contacted ? s.rescued / s.contacted : null, 0)],
      ].map(([l, v]) => (
        <div key={l} className="rounded-xl border border-zinc-200 bg-white/80 px-3 py-2.5">
          <dd className="text-xl font-semibold tabular-nums text-zinc-900">{v}</dd>
          <dt className="text-[11px] text-zinc-500">{l}</dt>
        </div>
      ))}
      <p className="col-span-3 flex items-center gap-1.5 text-[11px] text-zinc-400">
        <span className="live-dot size-1.5 rounded-full bg-emerald-500" /> Live from the pilot database
      </p>
    </dl>
  );
}

function StatsSkeleton() {
  return <div className="mt-8 h-[88px] max-w-md" />;
}
