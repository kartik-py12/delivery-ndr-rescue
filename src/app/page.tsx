import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { ArrowUpRight, Ban, CheckCheck, EyeOff, Hand, Languages, Repeat } from "lucide-react";
import { Logo } from "@/components/brand/Logo";
import { QuickStart } from "@/components/demo/QuickStart";
import { SimulateForm } from "@/components/demo/SimulateForm";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { publicStats } from "@/lib/ops/queries";
import { formatDuration, formatNumber, formatPct } from "@/lib/ops/format";

// The public submission repo unless a deployment points somewhere else.
const REPO_URL = process.env.NEXT_PUBLIC_REPO_URL || "https://github.com/kartik-py12/delivery-ndr-rescue";

const FLOW = [
  { title: "NDR feed", text: "Polls the TMS for open NDRs (the webhook is only a fast path) and dedupes by NDR id.", tag: "GET /v1/ndr?status=open" },
  { title: "Agent", text: "The model leads the conversation: it sees the masked chat, the shipment, the brand's rules and the bookable days, and decides what to say and which change to propose. Code checks every proposal and reply, and only a clear yes to a read-back writes.", tag: "model-led, code-guarded" },
  { title: "Chat or voice", text: "WhatsApp-style chat in the customer's language, with a call when the brand allows it.", tag: "en · hi · hinglish · ta" },
  { title: "TMS write-back", text: "Read back, wait for yes, then one write per change. Lost responses are verified by reading the shipment.", tag: "Idempotency-Key + verify" },
  { title: "Ops console", text: "Live queue, takeover, reasoning per turn, full timeline, and ₹ per rescued shipment.", tag: "J / K · T · H" },
];

const GUARDRAILS = [
  { icon: CheckCheck, title: "Reads back every change", text: "Days, addresses and payment switches get a yes before anything is written." },
  { icon: Ban, title: "Makes no promises", text: "Refunds, discounts, free delivery and cashback are blocked in all four languages." },
  { icon: Repeat, title: "Never books twice", text: "One Idempotency-Key per change; ambiguous writes are checked before any retry." },
  { icon: EyeOff, title: "Keeps PII masked", text: "The desk sees a first name and 98•••••521; the model never sees raw details." },
  { icon: Hand, title: "STOP means stop", text: "Opt-outs are stored by hashed phone and honoured for every future order." },
  { icon: Languages, title: "Says it's automated", text: "Human-feeling, never human-claiming; a person can take over at any time." },
];

export default function Home() {
  return (
    <div className="min-h-dvh bg-canvas">
      <header className="sticky top-0 z-30 border-b border-line bg-canvas/85 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-5">
          <Logo />
          <nav className="flex items-center gap-1 text-[13px]" aria-label="Main">
            <a href="#how" className="hidden rounded-md px-3 py-2 text-ink-2 hover:text-ink sm:block">
              How it works
            </a>
            <a href="#simulate" className="hidden rounded-md px-3 py-2 text-ink-2 hover:text-ink sm:block">
              Try it
            </a>
            {REPO_URL && (
              <a href={REPO_URL} className="hidden rounded-md px-3 py-2 text-ink-2 hover:text-ink sm:block" rel="noreferrer">
                GitHub
              </a>
            )}
            <ThemeToggle className="mx-1 hidden sm:inline-flex" />
            <Link href="/ops" className="inline-flex h-8 items-center gap-1 rounded-md bg-ink px-3 font-medium text-canvas hover:opacity-90">
              Ops console <ArrowUpRight className="size-3.5" aria-hidden />
            </Link>
          </nav>
        </div>
      </header>

      <section className="mx-auto grid max-w-6xl items-start gap-10 px-5 pt-14 pb-16 lg:grid-cols-[minmax(0,1fr)_420px] lg:pt-20">
        <div>
          <p className="text-[13px] font-medium text-accent-text">Dellivery · NDR rescue pilot</p>
          <h1 className="mt-4 max-w-[17ch] text-[40px] leading-[1.05] font-semibold tracking-[-0.035em] text-ink sm:text-[52px]">
            Failed COD deliveries, fixed in the customer&apos;s own language.
          </h1>
          <p className="mt-5 max-w-[60ch] text-[16px] leading-relaxed text-ink-2">
            About 18% of cash-on-delivery attempts fail. Within minutes, the agent chats with the customer in English, Hindi, Hinglish or Tamil, agrees a fix (a new slot, a corrected address, a
            switch to prepaid or a clean return), reads it back, and writes it to Dellivery&apos;s TMS exactly once.
          </p>
          <QuickStart />
          <Suspense fallback={<StatsSkeleton />}>
            <LiveStats />
          </Suspense>
        </div>

        <div id="simulate" className="scroll-mt-20 rounded-xl border border-line bg-surface p-5 shadow-pop">
          <h2 className="text-[15px] font-semibold">Simulate a customer</h2>
          <p className="mt-1 mb-4 text-[13px] leading-relaxed text-ink-3">Creates a real failed delivery in the TMS sandbox, then opens judge mode: you chat as the customer and watch the ops console reason about it live.</p>
          <SimulateForm />
        </div>
      </section>

      <section id="how" className="scroll-mt-14 border-y border-line bg-surface">
        <div className="mx-auto max-w-6xl px-5 py-14">
          <h2 className="text-[22px] font-semibold tracking-[-0.02em]">From a failed doorstep to a confirmed fix</h2>
          <p className="mt-2 max-w-[62ch] text-[14px] text-ink-2">Each step hands the next one structured data, never free text, and every step lands on the shipment&apos;s timeline.</p>
          <ol className="dot-grid mt-8 grid gap-px overflow-hidden rounded-lg border border-line bg-line md:grid-cols-5">
            {FLOW.map((s, i) => (
              <li key={s.title} className="relative bg-surface p-4">
                <div className="flex items-center justify-between">
                  <span className="num font-mono text-[11px] text-ink-3">{i + 1}</span>
                  {i < FLOW.length - 1 && (
                    <svg className="hidden size-4 text-ink-3 md:block" viewBox="0 0 16 16" aria-hidden>
                      <path d="M3 8h9m-3-3 3 3-3 3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </div>
                <p className="mt-3 text-[14px] font-semibold text-ink">{s.title}</p>
                <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{s.text}</p>
                <code className="mt-3 inline-block rounded bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-2">{s.tag}</code>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 py-14">
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <div>
            <h2 className="text-[22px] font-semibold tracking-[-0.02em]">Guardrails no brand can switch off</h2>
            <p className="mt-2 max-w-[48ch] text-[14px] leading-relaxed text-ink-2">
              Brands tune tone, allowed fixes, languages, timing and wording from the console. These six rules stay locked for everyone, and the TMS (30 requests a minute, flaky by design) is treated
              as unreliable from day one.
            </p>
          </div>
          <ul className="grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2">
            {GUARDRAILS.map((g) => (
              <li key={g.title} className="bg-surface p-4">
                <g.icon className="size-4 text-accent-text" aria-hidden />
                <p className="mt-2 text-[13.5px] font-semibold text-ink">{g.title}</p>
                <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{g.text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 pb-16">
        <div className="flex flex-col items-start justify-between gap-6 rounded-xl border border-line bg-surface p-6 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-[17px] font-semibold">Open the NDR desk</h2>
            <p className="mt-1 text-[13.5px] text-ink-2">Queue with saved views, per-turn reasoning, one-key takeover, replayable timelines, brand rules and pilot metrics.</p>
            <p className="num mt-3 font-mono text-[12px] text-ink-3">
              ritu / ritu-demo (ops head) · fatima / fatima-demo (desk lead)
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            {REPO_URL && (
              <a href={REPO_URL} rel="noreferrer" className="inline-flex h-10 items-center rounded-md px-4 text-[13px] font-medium text-ink ring-1 ring-line-strong ring-inset hover:bg-subtle">
                Source on GitHub
              </a>
            )}
            <Link href="/ops" className="inline-flex h-10 items-center gap-1.5 rounded-md bg-accent px-4 text-[13px] font-semibold text-accent-fg hover:bg-accent-hover">
              Open the console <ArrowUpRight className="size-4" aria-hidden />
            </Link>
          </div>
        </div>
      </section>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-6 text-xs text-ink-3">
          <Logo subtitle={false} />
          <p>Pilot build. Chats are handled by an automated assistant and recorded.</p>
        </div>
      </footer>
    </div>
  );
}

async function LiveStats() {
  await connection();
  let s: Awaited<ReturnType<typeof publicStats>> | null = null;
  try {
    s = await publicStats();
  } catch {
    s = null; // the landing page must render without a database
  }
  if (!s || !s.contacted) {
    return <p className="mt-8 max-w-[52ch] text-[13px] text-ink-3">Live pilot numbers appear here once conversations are running. Start one with the simulator.</p>;
  }
  const items = [
    { value: formatPct(s.rescued / s.contacted, 0), label: "of contacted customers rescued", sub: `${formatNumber(s.rescued)} of ${formatNumber(s.contacted)}` },
    { value: formatDuration(s.medianResolveSec), label: "median time to a rescue", sub: "first message to confirmed fix" },
    { value: formatNumber(s.writes), label: "TMS writes confirmed", sub: s.doubleReattempts === 0 ? "0 double re-attempts" : `${s.doubleReattempts} double re-attempts` },
  ];
  return (
    <div className="mt-10">
      <dl className="grid max-w-xl grid-cols-1 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-3">
        {items.map((i) => (
          <div key={i.label} className="bg-surface px-4 py-3.5">
            <dd className="num text-[26px] leading-none font-semibold tracking-[-0.03em] text-ink">{i.value}</dd>
            <dt className="mt-2 text-[12px] leading-snug text-ink-2">{i.label}</dt>
            <p className="num mt-0.5 text-[11px] text-ink-3">{i.sub}</p>
          </div>
        ))}
      </dl>
      <p className="mt-2 flex items-center gap-1.5 text-[11px] text-ink-3">
        <span className="relative flex size-1.5" aria-hidden>
          <span className="live-dot inline-flex size-1.5 rounded-full bg-ok" />
        </span>
        Live from the pilot database, including demo chats
      </p>
    </div>
  );
}

function StatsSkeleton() {
  return <div className="skeleton mt-10 h-[104px] max-w-xl rounded-lg" />;
}
