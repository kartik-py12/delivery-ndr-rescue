import Link from "next/link";
import { MessageSquareOff } from "lucide-react";
import { EmptyState, buttonClass } from "@/components/ui/primitives";

export default function ConversationNotFound() {
  return (
    <div className="p-6">
      <div className="rounded-xl border border-zinc-200 bg-white">
        <EmptyState icon={<MessageSquareOff className="size-5" />} title="Conversation not found">
          <p>It may have been removed, or the link is wrong.</p>
          <Link href="/ops" className={`${buttonClass("secondary", "sm")} mt-4`}>
            Back to the queue
          </Link>
        </EmptyState>
      </div>
    </div>
  );
}
