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
    <div className="flex h-[calc(100dvh-3.5rem)] flex-col lg:h-dvh">
      <div className="border-b border-zinc-200 bg-white px-6 py-3">
        <Skeleton className="h-5 w-56" />
        <Skeleton className="mt-2 h-3 w-80" />
      </div>
      <div className="flex flex-1 gap-4 p-6">
        <div className="flex-1 space-y-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className={i % 2 ? "ml-auto h-14 w-2/3" : "h-14 w-1/2"} />
          ))}
        </div>
        <Skeleton className="hidden h-96 w-[330px] xl:block" />
        <Skeleton className="hidden h-96 w-[400px] xl:block" />
      </div>
    </div>
  );
}
