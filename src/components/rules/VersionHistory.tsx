"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";
import { History, RotateCcw } from "lucide-react";
import type { BrandConfig } from "@/lib/brands/config";
import type { BrandVersion } from "@/lib/ops/brands";
import { displayName, formatDateTime } from "@/lib/ops/format";
import { changeLabel, diffConfigs } from "@/lib/ops/rules";
import { Button, Card, CardHeader, InlineError, Skeleton } from "@/components/ui/primitives";

/** Audit trail for one brand: who changed what and when, a field diff per version, one-click restore. */
export function VersionHistory({ brand, current, onRestored }: { brand: string; current: BrandConfig; onRestored: (cfg: BrandConfig, version: number) => void }) {
  const [versions, setVersions] = useState<BrandVersion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [restoring, setRestoring] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/ops/rules/versions?brand=${encodeURIComponent(brand)}`, { cache: "no-store" })
      .then(async (r) => {
        const data = (await r.json().catch(() => ({}))) as { versions?: BrandVersion[]; message?: string };
        if (!live) return;
        if (!r.ok) throw new Error(data.message ?? "Couldn't load history");
        setVersions(data.versions ?? []);
        setOpen(data.versions?.[0]?.version ?? null);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [brand]);

  async function restore(v: number) {
    if (!window.confirm(`Restore v${v} of ${brand}? It's saved as a new version, so nothing is lost.`)) return;
    setRestoring(v);
    setError(null);
    try {
      const res = await fetch("/api/ops/rules/restore", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ brand, version: v }) });
      const data = (await res.json().catch(() => ({}))) as { message?: string; version?: number; config?: BrandConfig };
      if (!res.ok) throw new Error(data.message ?? "Couldn't restore");
      onRestored(data.config!, data.version!);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't restore");
    } finally {
      setRestoring(null);
    }
  }

  return (
    <Card>
      <CardHeader title="History" description="Every save is a version. Open one to see what changed; restoring saves it again as the newest version." action={<History className="size-4 text-ink-3" aria-hidden />} />
      <div className="px-4 pb-4">
        {error && <InlineError>{error}</InlineError>}
        {versions === null && !error ? (
          <div className="space-y-2">
            <Skeleton className="h-9" />
            <Skeleton className="h-9" />
          </div>
        ) : versions && versions.length === 0 ? (
          <p className="rounded-md border border-dashed border-line px-3 py-5 text-center text-[12.5px] text-ink-3">No saved versions yet. This brand runs on the platform defaults; your first save becomes v1.</p>
        ) : (
          <ol className="divide-y divide-line rounded-md border border-line">
            {versions?.map((v, i) => {
              const prev = versions[i + 1];
              const changes = diffConfigs(prev?.config ?? null, v.config).filter((c) => c.path !== "brand");
              const isOpen = open === v.version;
              const isLive = i === 0 && diffConfigs(current, v.config).length === 0;
              return (
                <li key={v.id}>
                  <button type="button" onClick={() => setOpen(isOpen ? null : v.version)} aria-expanded={isOpen} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-subtle/60">
                    <span className="num w-8 shrink-0 font-mono text-[12px] font-semibold text-ink">v{v.version}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] text-ink">{v.changeNote || (prev ? `${changes.length} field${changes.length === 1 ? "" : "s"} changed` : "First saved profile")}</span>
                      <span className="block text-[11px] text-ink-3">
                        {displayName(v.changedBy)} · {formatDateTime(v.createdAt)} IST
                      </span>
                    </span>
                    {isLive && <span className="shrink-0 rounded bg-ok-soft px-1.5 py-px text-[10.5px] font-medium text-ok-text">live</span>}
                  </button>
                  {isOpen && (
                    <div className="space-y-2 border-t border-line bg-subtle/40 px-3 py-2.5">
                      {changes.length === 0 ? (
                        <p className="text-[12px] text-ink-3">Same as the version before it.</p>
                      ) : (
                        <table className="w-full table-fixed text-[11.5px]">
                          <caption className="sr-only">Changes in v{v.version}</caption>
                          <thead className="text-left text-ink-3">
                            <tr>
                              <th scope="col" className="w-[34%] pb-1 font-medium">Field</th>
                              <th scope="col" className="pb-1 font-medium">Before</th>
                              <th scope="col" className="pb-1 font-medium">After</th>
                            </tr>
                          </thead>
                          <tbody className="align-top">
                            {changes.map((c) => (
                              <tr key={c.path} className="border-t border-line">
                                <td className="py-1 pr-2 text-ink-2">{changeLabel(c.path)}</td>
                                <td className="py-1 pr-2">
                                  <span className={clsx("line-clamp-3 break-words", c.before ? "text-bad-text line-through decoration-bad/40" : "text-ink-3")}>{c.before || "default"}</span>
                                </td>
                                <td className="py-1">
                                  <span className={clsx("line-clamp-3 break-words", c.after ? "text-ok-text" : "text-ink-3")}>{c.after || "default"}</span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                      {!isLive && (
                        <Button size="sm" onClick={() => void restore(v.version)} disabled={restoring !== null}>
                          <RotateCcw className="size-3.5" aria-hidden /> {restoring === v.version ? "Restoring…" : `Restore v${v.version}`}
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </Card>
  );
}
