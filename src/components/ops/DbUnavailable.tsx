import { DatabaseZap } from "lucide-react";
import { EmptyState } from "@/components/ui/primitives";

/** Shown instead of a crash when the database can't be reached, so the console stays navigable. */
export function DbUnavailable({ error }: { error: unknown }) {
  console.error("[ops] data load failed", error);
  const missing = error instanceof Error && /DATABASE_URL/.test(error.message);
  return (
    <div className="rounded-lg border border-line bg-surface">
      <EmptyState icon={<DatabaseZap className="size-4" />} title={missing ? "Database not configured" : "Couldn't load data"}>
        {missing ? "Set DATABASE_URL and reload." : "The database didn't answer. Reload once it's reachable; nothing you saved is lost."}
      </EmptyState>
    </div>
  );
}
