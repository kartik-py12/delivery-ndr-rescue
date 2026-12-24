import { Suspense } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { requireUser } from "@/lib/auth";
import { getConversation } from "@/lib/ops/queries";
import { ConversationView } from "@/components/ops/ConversationView";
import { DbUnavailable } from "@/components/ops/DbUnavailable";
import { Skeleton } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Conversation" };

export default function ConversationPage({ params }: PageProps<"/ops/c/[id]">) {
  return (
    <Suspense fallback={<ConversationSkeleton />}>
      <ConversationLoader params={params} />
    </Suspense>
  );
}

async function ConversationLoader({ params }: { params: PageProps<"/ops/c/[id]">["params"] }) {
  const [{ id }, me] = await Promise.all([params, requireUser()]);
  let detail;
  try {
    detail = await getConversation(id);
  } catch (e) {
    return (
      <div className="p-6">
        <DbUnavailable error={e} />
      </div>
    );
  }
  if (!detail) notFound();
  return <ConversationView initial={detail} me={me} />;
}

function ConversationSkeleton() {
  return (
    <div className="flex h-[calc(100dvh-3rem)] flex-col lg:h-dvh" aria-busy="true" aria-label="Loading the conversation">
      <div className="border-b border-line bg-surface px-5 py-3">
        <Skeleton className="h-5 w-56" />
        <Skeleton className="mt-2 h-3 w-80" />
      </div>
      <div className="flex flex-1">
        <div className="flex-1 space-y-4 p-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className={i % 2 ? "ml-auto h-14 w-2/3" : "h-14 w-1/2"} />
          ))}
        </div>
        <div className="hidden w-[420px] border-l border-line bg-surface p-4 xl:block">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="mt-4 h-40 w-full" />
          <Skeleton className="mt-4 h-64 w-full" />
        </div>
      </div>
    </div>
  );
}
