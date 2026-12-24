import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { Metadata } from "next";
import { getChatMessages, getDemoDetailByToken } from "@/lib/ops/queries";
import { CustomerChat } from "@/components/chat/CustomerChat";
import { DemoMirror } from "@/components/demo/DemoMirror";
import { JudgeTabs } from "@/components/demo/JudgeTabs";
import { scriptedReplies } from "@/components/demo/scripted";
import { Logo } from "@/components/brand/Logo";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { Skeleton } from "@/components/ui/primitives";

export const metadata: Metadata = {
  title: "Judge mode",
  robots: { index: false, follow: false }, // the token is a secret link
  referrer: "no-referrer",
};

export default function JudgePage({ params }: PageProps<"/demo/[token]">) {
  return (
    <div className="flex h-dvh flex-col bg-canvas">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface px-4 py-2.5">
        <Link href="/" aria-label="Dellivery NDR Rescue home">
          <Logo />
        </Link>
        <div className="min-w-0 flex-1 border-l border-line pl-4">
          <p className="text-[13px] font-semibold">Judge mode</p>
          <p className="truncate text-xs text-ink-3">Chat as the customer on the left; watch the agent&apos;s reasoning, TMS write-back and timeline update on the right.</p>
        </div>
        <ThemeToggle />
        <Link href="/#simulate" className="inline-flex h-8 items-center rounded-md px-3 text-[13px] font-medium text-ink-2 ring-1 ring-line-strong ring-inset hover:bg-subtle">
          New customer
        </Link>
      </header>
      <Suspense fallback={<JudgeSkeleton />}>
        <JudgeLoader params={params} />
      </Suspense>
    </div>
  );
}

async function JudgeLoader({ params }: { params: PageProps<"/demo/[token]">["params"] }) {
  const { token } = await params;
  await connection();
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(token)) notFound();
  const detail = await getDemoDetailByToken(token).catch(() => null);
  if (!detail) notFound();
  const messages = await getChatMessages(detail.conversation.id);
  const c = detail.conversation;
  const customer = (
    <CustomerChat
      token={token}
      embedded
      voiceEnabled={process.env.NEXT_PUBLIC_VOICE_ENABLED === "true"}
      initial={{ conversation: { brand: c.brand, status: c.status, language: c.language }, messages }}
      scripted={scriptedReplies(c.reason, c.language)}
      footer={
        <p className="text-center text-[11px] text-ink-3">
          <Link href={`/c/${token}`} className="underline decoration-line-strong underline-offset-2 hover:text-ink">
            Open the customer chat on its own
          </Link>{" "}
          · desk logins ritu / ritu-demo, fatima / fatima-demo
        </p>
      }
    />
  );
  return <JudgeTabs customer={customer} ops={<DemoMirror token={token} initial={detail} />} />;
}

function JudgeSkeleton() {
  return (
    <div className="grid min-h-0 flex-1 gap-4 p-4 lg:grid-cols-[400px_minmax(0,1fr)]" aria-busy="true" aria-label="Loading judge mode">
      <Skeleton className="h-full min-h-[500px] rounded-[22px]" />
      <Skeleton className="hidden h-full lg:block" />
    </div>
  );
}
