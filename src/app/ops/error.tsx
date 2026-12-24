"use client";

import { useEffect } from "react";
import { TriangleAlert } from "lucide-react";
import { Button, EmptyState } from "@/components/ui/primitives";

/** Last-resort boundary for the console: say what happened and offer a retry, keep the sidebar. */
export default function OpsError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("[ops] render failed", error);
  }, [error]);
  return (
    <div className="p-6">
      <div className="rounded-lg border border-line bg-surface">
        <EmptyState icon={<TriangleAlert className="size-4" />} title="This page hit an error">
          <p>Nothing you saved is lost. Try again; if it keeps happening, share the reference below with the team.</p>
          {error.digest && <p className="num mt-2 font-mono text-[11px] text-ink-3">ref {error.digest}</p>}
          <Button variant="secondary" size="sm" className="mt-4" onClick={reset}>
            Try again
          </Button>
        </EmptyState>
      </div>
    </div>
  );
}
