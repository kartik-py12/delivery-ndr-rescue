import { DatabaseZap } from "lucide-react";
import { EmptyState } from "@/components/ui/primitives";

/** Shown instead of a crash when the database can't be reached, so the console stays navigable. */
export function DbUnavailable({ error }: { error: unknown }) {
  console.error("[ops] data load failed", error);
  const missing = error instanceof Error && /DATABASE_URL/.test(error.message);
  return (
    <div className="rounded-xl border border-zinc-200 bg-white">
      <EmptyState icon={<DatabaseZap className="size-5" />} title={missing ? "Database not configured" : "Couldn't load data"}>
        {missing ? "Set DATABASE_URL and reload." : "The database didn't answer. This page will work again once it's reachable — try reloading."}
      </EmptyState>
    </div>
  );
}
