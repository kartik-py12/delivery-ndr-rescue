import clsx from "clsx";

/** Original mark: a parcel corner with a looping "second chance" arrow. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={clsx("shrink-0", className)} aria-hidden>
      <rect width="32" height="32" rx="8" className="fill-zinc-900" />
      <path d="M9 11.5 16 8l7 3.5v9L16 24l-7-3.5z" fill="none" stroke="#34d399" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M12.5 17.2a3.6 3.6 0 1 0 1.2-3.4" fill="none" stroke="white" strokeWidth="1.8" strokeLinecap="round" />
      <path d="m12.2 11.6.9 2.6 2.6-.6" fill="none" stroke="white" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Logo({ className, subtitle = true }: { className?: string; subtitle?: boolean }) {
  return (
    <span className={clsx("inline-flex items-center gap-2.5", className)}>
      <LogoMark className="size-8" />
      <span className="flex flex-col leading-none">
        <span className="text-[15px] font-semibold tracking-tight text-zinc-900">Dellivery</span>
        {subtitle && <span className="mt-0.5 text-[11px] font-medium text-zinc-500">NDR Rescue</span>}
      </span>
    </span>
  );
}
