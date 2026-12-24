import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { Metadata, Viewport } from "next";
import { getChatByToken, getChatMessages } from "@/lib/ops/queries";
import { CustomerChat } from "@/components/chat/CustomerChat";

export const metadata: Metadata = {
  title: "Delivery chat",
  robots: { index: false, follow: false }, // the token is a secret link
  referrer: "no-referrer",
};
export const viewport: Viewport = { themeColor: "#075e54" };

export default function ChatPage({ params }: PageProps<"/c/[token]">) {
  return (
    <Suspense fallback={<ChatSkeleton />}>
      <ChatLoader params={params} />
    </Suspense>
  );
}

async function ChatLoader({ params }: { params: PageProps<"/c/[token]">["params"] }) {
  const { token } = await params;
  await connection();
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(token)) notFound();
  const convo = await getChatByToken(token);
  if (!convo) notFound();
  const messages = await getChatMessages(convo.id);
  return <CustomerChat token={token} initial={{ conversation: { brand: convo.brand, status: convo.status, language: convo.language }, messages }} />;
}

function ChatSkeleton() {
  return (
    <div className="flex h-dvh flex-col bg-zinc-200 sm:items-center sm:justify-center sm:p-6">
      <div className="flex h-full w-full flex-col overflow-hidden bg-white sm:h-[min(860px,100%)] sm:max-w-[440px] sm:rounded-[28px] sm:shadow-2xl">
        <div className="h-14 bg-wa-header" />
        <div className="wa-wallpaper flex-1" />
        <div className="h-14 bg-[#f0f2f5]" />
      </div>
    </div>
  );
}
