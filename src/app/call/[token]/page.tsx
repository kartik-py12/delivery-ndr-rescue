import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { Metadata, Viewport } from "next";
import { liveKitEnv } from "@/lib/voice/config";
import { VoiceError, assertCallable, callInfo, loadCallByToken } from "@/lib/voice/session";
import { IncomingCall, type CallBlock } from "@/components/voice/IncomingCall";

export const metadata: Metadata = {
  title: "Incoming call",
  robots: { index: false, follow: false }, // the token is a secret link
  referrer: "no-referrer",
};
export const viewport: Viewport = { themeColor: "#0b0b12" };

type Params = Promise<{ token: string }>;

export default function CallPage({ params }: { params: Params }) {
  return (
    <Suspense fallback={<div className="min-h-dvh bg-[#0b0b12]" />}>
      <CallLoader params={params} />
    </Suspense>
  );
}

async function CallLoader({ params }: { params: Params }) {
  const { token } = await params;
  await connection();
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(token)) notFound();
  const row = await loadCallByToken(token);
  if (!row) notFound();

  const info = callInfo(row);
  let block: CallBlock | null = null;
  if (process.env.NEXT_PUBLIC_VOICE_ENABLED !== "true" || !liveKitEnv()) {
    block = { code: "voice_unconfigured", message: "Voice calls aren't available right now. You can carry on in the chat." };
  } else {
    try {
      await assertCallable(row);
    } catch (e) {
      if (!(e instanceof VoiceError)) throw e;
      block = { code: e.code, message: e.message };
    }
  }
  return <IncomingCall token={token} brand={info.brand} item={info.item} language={info.language} block={block} />;
}
