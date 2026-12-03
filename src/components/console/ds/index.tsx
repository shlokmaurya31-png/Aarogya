import Link from "next/link";
import type { ReactNode } from "react";

/**
 * Command centre §17.3: the console design system's server-safe primitives. Colours come only from the cc-* tokens
 * (globals.css), so light and dark both pass contrast (tokens.test.ts). Client pieces: DataTable, ChartCard, Drawer,
 * Modal (their own files).
 */
export type Tone = "neutral" | "good" | "warn" | "bad" | "info" | "accent";
const TONE: Record<Tone, string> = {
  neutral: "bg-cc-surface-2 text-cc-ink-2 border-cc-line",
  good: "bg-cc-good-tint text-cc-good border-transparent",
  warn: "bg-cc-warn-tint text-cc-warn border-transparent",
  bad: "bg-cc-bad-tint text-cc-bad border-transparent",
  info: "bg-cc-info-tint text-cc-info border-transparent",
  accent: "bg-cc-accent-tint text-cc-accent border-transparent",
};

export function Badge({ tone = "neutral", children, testId }: { tone?: Tone; children: ReactNode; testId?: string }) {
  return <span data-testid={testId} className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${TONE[tone]}`}>{children}</span>;
}

export function PageHeader({ title, intro, actions }: { title: string; intro?: string; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-cc-ink">{title}</h1>
        {intro ? <p className="mt-1 max-w-3xl text-sm text-cc-ink-2">{intro}</p> : null}
      </div>
      {actions ? <div className="cc-noprint flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function Section({ title, description, actions, children, testId, className = "" }: { title: string; description?: string; actions?: ReactNode; children: ReactNode; testId?: string; className?: string }) {
  return (
    <section aria-label={title} data-testid={testId} className={`cc-avoid-break rounded-lg border border-cc-line bg-cc-surface p-4 ${className}`}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div><h2 className="text-base font-semibold text-cc-ink">{title}</h2>{description ? <p className="mt-0.5 text-xs text-cc-ink-3">{description}</p> : null}</div>
        {actions ? <div className="cc-noprint flex items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

const fmtValue = (v: number | string, unit?: "usd" | "inr" | "pct" | "min" | "bytes") => {
  if (typeof v !== "number") return v;
  if (unit === "usd") return `$${(v / 1_000_000).toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`;
  if (unit === "inr") return `₹${(v / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
  if (unit === "pct") return `${v.toLocaleString("en-IN", { maximumFractionDigits: 1 })}%`;
  if (unit === "min") return `${v.toLocaleString("en-IN", { maximumFractionDigits: 1 })} min`;
  if (unit === "bytes") return bytes(v);
  return v.toLocaleString("en-IN");
};
export const bytes = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${(n / 1e3).toFixed(1)} kB` : `${n} B`);
export { fmtValue };

/** A KPI tile: value (suppressed-aware: "<5" passes through), the previous period and the change, a sparkline, a
 *  drill-down link and a state (pending: no key, or no data). */
export function KpiTile({ label, value, prev, change, href, unit, testId, spark, state, hint, goodWhen = "up" }: {
  label: string; value: number | string | null; prev?: number | string | null; change?: number | null; href?: string; unit?: "usd" | "inr" | "pct" | "min" | "bytes";
  testId?: string; spark?: (number | null)[]; state?: "pending" | "empty"; hint?: string; goodWhen?: "up" | "down";
}) {
  const good = change == null ? null : goodWhen === "up" ? change >= 0 : change <= 0;
  const body = (
    <>
      <dt className="flex items-center justify-between gap-2 text-xs font-medium text-cc-ink-2"><span>{label}</span>{href ? <span aria-hidden className="text-cc-ink-3">→</span> : null}</dt>
      <dd className="cc-num mt-1 text-[1.65rem] font-semibold leading-tight text-cc-ink">{state === "pending" ? <span className="text-base font-medium text-cc-ink-3">pending</span> : value === null || value === undefined ? "—" : fmtValue(value, unit)}</dd>
      {prev !== undefined && state !== "pending" ? (
        <dd className="cc-num mt-0.5 text-xs text-cc-ink-3">before {prev === null ? "—" : fmtValue(prev, unit)}{change != null ? <span className={`ml-1 font-medium ${good ? "text-cc-good" : "text-cc-bad"}`}>{change >= 0 ? "▲" : "▼"} {Math.abs(change)}%</span> : null}</dd>
      ) : hint ? <dd className="mt-0.5 text-xs text-cc-ink-3">{hint}</dd> : null}
      {spark && spark.length > 1 ? <dd aria-hidden className="mt-2"><Sparkline points={spark} /></dd> : null}
    </>
  );
  const cls = "block h-full rounded-lg border border-cc-line bg-cc-surface p-3 transition-colors";
  return href
    ? <div data-testid={testId} className="h-full"><Link href={href} className={`${cls} hover:border-cc-accent`} aria-label={`${label}: ${state === "pending" ? "pending" : value === null ? "no data" : fmtValue(value ?? 0, unit)}. Open details`}><dl>{body}</dl></Link></div>
    : <div data-testid={testId} className={cls}><dl>{body}</dl></div>;
}

/** A tiny inline SVG sparkline (no client JS). Missing ("<5") points are gaps. */
export function Sparkline({ points, height = 28 }: { points: (number | null)[]; height?: number }) {
  const w = 120, vals = points.filter((p): p is number => p !== null);
  if (!vals.length) return null;
  const max = Math.max(...vals), min = Math.min(...vals), span = max - min || 1;
  let d = "", pen = false;
  points.forEach((p, i) => {
    if (p === null) { pen = false; return; }
    const x = (i / (points.length - 1)) * w, y = height - 2 - ((p - min) / span) * (height - 4);
    d += `${pen ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`; pen = true;
  });
  return <svg viewBox={`0 0 ${w} ${height}`} width="100%" height={height} preserveAspectRatio="none"><path d={d} fill="none" stroke="var(--cc-accent)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" /></svg>;
}

export function KpiRow({ children, label = "Key figures" }: { children: ReactNode; label?: string }) {
  return <div role="group" aria-label={label} className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">{children}</div>;
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div data-state="empty" className="rounded-lg border border-dashed border-cc-line-strong bg-cc-surface px-4 py-8 text-center">
      <p className="text-sm font-semibold text-cc-ink">{title}</p>
      {children ? <p className="mx-auto mt-1 max-w-md text-sm text-cc-ink-2">{children}</p> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

/** "pending: no key": data that waits on a token or an import, with the runbook step that turns it on. */
export function PendingState({ what, how, testId }: { what: string; how: string; testId?: string }) {
  return (
    <div data-state="pending" data-testid={testId} className="rounded-lg border border-cc-line bg-cc-surface-2 px-4 py-4 text-sm">
      <p className="font-semibold text-cc-ink"><Badge tone="warn">pending</Badge> <span className="ml-1">{what}</span></p>
      <p className="mt-1 text-cc-ink-2">{how}</p>
    </div>
  );
}

export function ErrorState({ title = "This couldn't load", errorId, children }: { title?: string; errorId?: string; children?: ReactNode }) {
  return (
    <div role="alert" data-state="error" className="rounded-lg border border-cc-bad bg-cc-bad-tint px-4 py-4 text-sm text-cc-bad">
      <p className="font-semibold">{title}</p>
      {children ? <p className="mt-1">{children}</p> : null}
      {errorId ? <p className="mt-1 text-xs">Error id: <code>{errorId}</code></p> : null}
    </div>
  );
}

export function Skeleton({ className = "h-4 w-full" }: { className?: string }) {
  return <div aria-hidden className={`cc-skeleton ${className}`} />;
}
/** A whole screen's loading state: header, KPI row, two chart cards, a table. */
export function ScreenSkeleton() {
  return (
    <div aria-busy="true" aria-live="polite" className="space-y-5">
      <span className="sr-only">Loading…</span>
      <Skeleton className="h-7 w-64" /><Skeleton className="h-4 w-96 max-w-full" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>
      <div className="grid gap-4 lg:grid-cols-2"><Skeleton className="h-64" /><Skeleton className="h-64" /></div>
      <Skeleton className="h-48" />
    </div>
  );
}

export function Timeline({ items, label }: { items: { at: string; title: ReactNode; detail?: ReactNode; tone?: Tone }[]; label: string }) {
  if (!items.length) return <EmptyState title="Nothing yet" />;
  return (
    <ol aria-label={label} className="relative space-y-3 border-l border-cc-line pl-4">
      {items.map((i, n) => (
        <li key={n} className="relative">
          <span aria-hidden className={`absolute -left-[1.4rem] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-cc-surface ${i.tone === "bad" ? "bg-cc-bad" : i.tone === "good" ? "bg-cc-good" : i.tone === "warn" ? "bg-cc-warn" : "bg-cc-accent"}`} />
          <p className="text-xs text-cc-ink-3"><time>{i.at}</time></p>
          <p className="text-sm text-cc-ink">{i.title}</p>
          {i.detail ? <p className="text-xs text-cc-ink-2">{i.detail}</p> : null}
        </li>
      ))}
    </ol>
  );
}

/** A plain key-value list (definitions). */
export function Facts({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
      {items.map((i) => <div key={i.label} className="flex justify-between gap-3 border-b border-cc-line py-1"><dt className="text-cc-ink-2">{i.label}</dt><dd className="cc-num text-right text-cc-ink">{i.value}</dd></div>)}
    </dl>
  );
}

export function Grid({ cols = 2, children }: { cols?: 2 | 3; children: ReactNode }) {
  return <div className={`grid gap-4 ${cols === 3 ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}>{children}</div>;
}

/** Buttons and links that look like buttons. */
export const btn = {
  primary: "inline-flex items-center gap-1 rounded-md bg-cc-accent px-3 py-1.5 text-sm font-medium text-cc-accent-ink hover:opacity-90 disabled:opacity-60",
  secondary: "inline-flex items-center gap-1 rounded-md border border-cc-line-strong bg-cc-surface px-3 py-1.5 text-sm font-medium text-cc-ink hover:bg-cc-surface-2 disabled:opacity-60",
  danger: "inline-flex items-center gap-1 rounded-md bg-cc-bad px-3 py-1.5 text-sm font-medium text-cc-surface hover:opacity-90 disabled:opacity-60",
  ghost: "inline-flex items-center gap-1 rounded-md px-2 py-1 text-sm text-cc-ink-2 hover:bg-cc-surface-2 hover:text-cc-ink",
};
export const input = "rounded-md border border-cc-line-strong bg-cc-surface px-2 py-1 text-sm text-cc-ink";
