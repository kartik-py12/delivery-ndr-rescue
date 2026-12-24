// Small, token-driven building blocks shared by every ops page. Colours come from the semantic
// tokens in globals.css (surface, line, ink, accent, ok/warn/bad), so light and dark both work.
import clsx from "clsx";
import type { ComponentProps, ReactNode } from "react";
import type { Tone } from "@/lib/ops/format";

const PILL: Record<Tone, string> = {
  neutral: "bg-subtle text-ink-2 ring-line",
  accent: "bg-accent-soft text-accent-text ring-accent-line",
  ok: "bg-ok-soft text-ok-text ring-ok-line",
  warn: "bg-warn-soft text-warn-text ring-warn-line",
  bad: "bg-bad-soft text-bad-text ring-bad-line",
};
const DOT: Record<Tone, string> = {
  neutral: "bg-ink-3",
  accent: "bg-accent",
  ok: "bg-ok",
  warn: "bg-warn",
  bad: "bg-bad",
};

export function Pill({ tone = "neutral", dot, children, className, title }: { tone?: Tone; dot?: boolean; children: ReactNode; className?: string; title?: string }) {
  return (
    <span
      title={title}
      className={clsx("inline-flex h-5 shrink-0 items-center gap-1.5 rounded-full px-2 text-[11px] font-medium whitespace-nowrap ring-1 ring-inset", PILL[tone], className)}
    >
      {dot && <span className={clsx("size-1.5 rounded-full", DOT[tone])} aria-hidden />}
      {children}
    </span>
  );
}

export function Dot({ tone = "neutral", className }: { tone?: Tone; className?: string }) {
  return <span className={clsx("inline-block size-1.5 shrink-0 rounded-full", DOT[tone], className)} aria-hidden />;
}

const LANG_SHORT: Record<string, string> = { en: "EN", hi: "HI", hinglish: "HING", ta: "TA" };
const LANG_FULL: Record<string, string> = { en: "English", hi: "Hindi", hinglish: "Hinglish", ta: "Tamil" };

export function LangBadge({ lang, className }: { lang: string | null | undefined; className?: string }) {
  const short = lang ? LANG_SHORT[lang] ?? lang.toUpperCase() : "—";
  return (
    <span
      title={lang ? LANG_FULL[lang] ?? lang : "Language not detected yet"}
      className={clsx("inline-flex h-[18px] shrink-0 items-center rounded border border-line bg-surface px-1 font-mono text-[10px] font-medium tracking-wide text-ink-2", className)}
    >
      {short}
    </span>
  );
}

export function Card({ className, children, ...rest }: ComponentProps<"section">) {
  return (
    <section className={clsx("rounded-lg border border-line bg-surface", className)} {...rest}>
      {children}
    </section>
  );
}

export function CardHeader({ title, description, action, className }: { title: ReactNode; description?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <header className={clsx("flex items-start justify-between gap-3 px-4 pt-3.5 pb-2", className)}>
      <div className="min-w-0">
        <h2 className="text-[13px] font-semibold text-ink">{title}</h2>
        {description && <p className="mt-0.5 text-xs leading-relaxed text-ink-3">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </header>
  );
}

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "accent" | "warn";
const BUTTON: Record<ButtonVariant, string> = {
  primary: "bg-ink text-canvas hover:opacity-90 disabled:opacity-40",
  accent: "bg-accent text-accent-fg hover:bg-accent-hover disabled:opacity-50",
  warn: "bg-warn text-[#1d1300] hover:brightness-95 disabled:opacity-50",
  secondary: "bg-surface text-ink ring-1 ring-inset ring-line-strong hover:bg-subtle disabled:text-ink-3",
  ghost: "text-ink-2 hover:bg-subtle hover:text-ink disabled:text-ink-3",
  danger: "bg-surface text-bad-text ring-1 ring-inset ring-bad-line hover:bg-bad-soft",
};

export function buttonClass(variant: ButtonVariant = "secondary", size: "xs" | "sm" | "md" | "lg" = "md") {
  return clsx(
    "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-[color,background-color,opacity,box-shadow] duration-150 disabled:cursor-not-allowed",
    size === "xs" ? "h-6 px-2 text-[11px]" : size === "sm" ? "h-7 px-2.5 text-xs" : size === "lg" ? "h-10 px-4 text-sm" : "h-8 px-3 text-[13px]",
    BUTTON[variant],
  );
}

export function Button({ variant = "secondary", size = "md", className, type = "button", ...rest }: ComponentProps<"button"> & { variant?: ButtonVariant; size?: "xs" | "sm" | "md" | "lg" }) {
  return <button type={type} className={clsx(buttonClass(variant, size), className)} {...rest} />;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx("skeleton rounded-md", className)} aria-hidden />;
}

export function EmptyState({ icon, title, children, className }: { icon?: ReactNode; title: string; children?: ReactNode; className?: string }) {
  return (
    <div className={clsx("flex flex-col items-center justify-center px-6 py-14 text-center", className)}>
      {icon && <div className="mb-3 flex size-9 items-center justify-center rounded-md border border-line bg-subtle text-ink-3">{icon}</div>}
      <p className="text-sm font-medium text-ink">{title}</p>
      {children && <div className="mt-1 max-w-sm text-[13px] leading-relaxed text-ink-3">{children}</div>}
    </div>
  );
}

/** Page heading row used by the ops pages. Title is the only large text on the page. */
export function PageHeader({ title, description, actions, meta }: { title: string; description?: ReactNode; actions?: ReactNode; meta?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        <div className="flex items-center gap-3">
          <h1 className="text-[19px] font-semibold tracking-[-0.01em] text-ink">{title}</h1>
          {meta}
        </div>
        {description && <p className="mt-1 max-w-[72ch] text-[13px] leading-relaxed text-ink-3">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function KeyValue({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <dt className="shrink-0 text-xs text-ink-3">{label}</dt>
      <dd className={clsx("min-w-0 text-right text-[13px] text-ink", mono && "num font-mono text-xs")}>{children}</dd>
    </div>
  );
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd className={clsx("inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-line-strong bg-surface px-1 font-mono text-[10px] font-medium text-ink-2 shadow-[0_1px_0_var(--line-strong)]", className)}>
      {children}
    </kbd>
  );
}

/** Segmented control: one choice out of a few, rendered as a radiogroup. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  size = "sm",
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: readonly { value: T; label: ReactNode; title?: string }[];
  label: string;
  size?: "xs" | "sm";
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={clsx("inline-flex rounded-md border border-line bg-subtle p-0.5", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={clsx(
            "rounded-[5px] font-medium whitespace-nowrap transition-colors",
            size === "xs" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs",
            value === o.value ? "bg-surface text-ink shadow-sm" : "text-ink-3 hover:text-ink",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function InlineError({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <p id={id} role="alert" className="mt-1.5 text-xs text-bad-text">
      {children}
    </p>
  );
}
