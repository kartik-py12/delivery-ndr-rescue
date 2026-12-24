import clsx from "clsx";

/**
 * Original Dellivery mark: a "D" drawn as a delivery route. The bowl leaves the door, swings
 * round and comes back with an arrowhead — the second attempt — around a square parcel.
 */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" className={clsx("shrink-0", className)} aria-hidden>
      <rect width="28" height="28" rx="7" className="fill-ink" />
      <path d="M9 19.5V8.5h4.5a5.5 5.5 0 0 1 0 11H12" fill="none" className="stroke-canvas" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="m13.6 17.4-2.1 2.1 2.1 2.1" fill="none" className="stroke-canvas" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="12.3" y="12.1" width="3.8" height="3.8" rx="0.8" className="fill-[#8b8dff]" />
    </svg>
  );
}

export function Logo({ className, subtitle = true }: { className?: string; subtitle?: boolean }) {
  return (
    <span className={clsx("inline-flex items-center gap-2", className)}>
      <LogoMark className="size-7" />
      <span className="flex flex-col leading-none">
        <span className="text-[14px] font-semibold tracking-[-0.015em] text-ink">Dellivery</span>
        {subtitle && <span className="mt-[3px] text-[11px] text-ink-3">NDR Rescue</span>}
      </span>
    </span>
  );
}
