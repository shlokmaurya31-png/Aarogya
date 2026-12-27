import Link from "next/link";
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { changeOf, type Trend } from "@/lib/patient/trends";

/**
 * The original Aarogya look (docs/UI_RESTORE_DESIGN.md), as one kit for the patient app and Clinic: warm cards with a
 * hairline border, small capitals labels, round tinted icons, pill tabs and buttons. Tokens only, so light and dark
 * both work. No library: motion is CSS (`aarogya-rise`, off under reduced motion) and charts are inline SVG.
 */

export type Tone = "brand" | "good" | "warn" | "bad" | "neutral";
const TINT: Record<Tone, string> = {
  brand: "bg-cyan/10 text-cyan", good: "bg-emerald/10 text-emerald", warn: "bg-amber/10 text-amber", bad: "bg-red/10 text-red", neutral: "bg-fill-muted text-text-secondary",
};
const PILL: Record<Tone, string> = {
  brand: "border-cyan/20 bg-cyan/10 text-cyan", good: "border-emerald/25 bg-emerald/10 text-emerald", warn: "border-amber/25 bg-amber/10 text-amber",
  bad: "border-red/25 bg-red/10 text-red dark:text-[#fca5a5]", neutral: "border-hairline bg-fill-muted text-text-secondary",
};

/** Buttons, as class names, so a <button> and a <Link> look the same. */
export const pill = {
  primary: "inline-flex items-center justify-center gap-1.5 rounded-full bg-cyan px-4 py-2 text-[13px] font-medium text-ink transition hover:brightness-110 active:scale-[0.98] disabled:opacity-50",
  plain: "inline-flex items-center justify-center gap-1.5 rounded-full border border-hairline px-4 py-2 text-[13px] font-medium text-text-secondary transition hover:border-cyan/30 hover:text-cyan disabled:opacity-50",
} as const;

export const TITLE = "text-[22px] font-semibold leading-tight tracking-tight text-text-primary sm:text-[24px]";

export function SectionHeader({ eyebrow, title, subtitle, action, titleTestId }: { eyebrow?: ReactNode; title: ReactNode; subtitle?: ReactNode; action?: ReactNode; titleTestId?: string }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      {/* The title keeps at least 40% of the row: a long action (a big family's names) wraps instead of crushing it. */}
      <div className="min-w-0 sm:flex-1">
        {eyebrow ? <p className="kit-eyebrow mb-1.5">{eyebrow}</p> : null}
        <h1 className={TITLE} data-testid={titleTestId}>{title}</h1>
        {subtitle ? <p className="mt-1 text-[13px] text-text-secondary">{subtitle}</p> : null}
      </div>
      {action ? <div className="flex flex-wrap items-center gap-2 sm:max-w-[60%] sm:shrink-0 sm:justify-end">{action}</div> : null}
    </div>
  );
}

/** A card. `rise` is its place in the entrance (0 first); leave it out for a card that shouldn't move. */
export function KitCard({ label, action, children, className, rise, testId }: { label?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; rise?: number; testId?: string }) {
  return (
    <section className={cn("min-w-0 rounded-[20px] border border-hairline bg-card p-4 sm:p-5", rise !== undefined && "aarogya-rise", className)} style={rise ? { animationDelay: `${rise * 60}ms` } : undefined} data-testid={testId}>
      {label || action ? (
        <div className="mb-3 flex min-h-6 items-center justify-between gap-3">
          {label ? <h2 className="type-label min-w-0">{label}</h2> : <span />}
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function IconCircle({ icon: Icon, tone = "brand", square, size = "md" }: { icon: LucideIcon; tone?: Tone; square?: boolean; size?: "sm" | "md" }) {
  return (
    <span aria-hidden className={cn("flex shrink-0 items-center justify-center", size === "sm" ? "size-8" : "size-10", square ? "rounded-2xl" : "rounded-full", TINT[tone])}>
      <Icon size={size === "sm" ? 14 : 17} />
    </span>
  );
}

export function Pill({ children, tone = "neutral", dot = true, testId }: { children: ReactNode; tone?: Tone; dot?: boolean; testId?: string }) {
  return (
    <span className={cn("inline-flex w-fit items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[12px] font-medium leading-5", PILL[tone])} data-testid={testId}>
      {dot ? <span aria-hidden className="size-1.5 rounded-full bg-current" /> : null}{children}
    </span>
  );
}

/** A large number with its label (the hospital portal's top row). */
export function StatCard({ label, value, detail, testId, rise }: { label: string; value: ReactNode; detail?: ReactNode; testId?: string; rise?: number }) {
  return (
    <KitCard rise={rise}>
      <p className="type-label">{label}</p>
      <p className="mt-2 text-[26px] font-semibold leading-tight tabular-nums text-text-primary" data-testid={testId}>{value}</p>
      {detail ? <p className="mt-0.5 text-[12px] text-text-tertiary">{detail}</p> : null}
    </KitCard>
  );
}

/** A small filled tile: a value over its name (the patient card's age, sex and blood group). */
export function Tile({ name, value }: { name: string; value: ReactNode }) {
  return (
    <div className="rounded-2xl bg-fill-muted px-3 py-3 text-center">
      <p className="truncate text-[15px] font-semibold text-text-primary">{value}</p>
      <p className="mt-0.5 text-[11px] text-text-tertiary">{name}</p>
    </div>
  );
}
export function OutlinedTile({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-hairline px-3.5 py-3">
      <p className="text-[12px] text-text-tertiary">{name}</p>
      <div className="mt-1 text-[13px] font-medium text-text-primary">{children}</div>
    </div>
  );
}

/** A row in a list: a round icon, a title, a detail line and what's at the end. */
export function Row({ icon, tone, title, detail, end, square }: { icon: LucideIcon; tone?: Tone; title: ReactNode; detail?: ReactNode; end?: ReactNode; square?: boolean }) {
  return (
    <div className="flex items-start gap-3">
      <IconCircle icon={icon} tone={tone} square={square} size="sm" />
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-medium text-text-primary">{title}</p>
        {detail ? <p className="mt-0.5 text-[12px] text-text-tertiary">{detail}</p> : null}
      </div>
      {end ? <div className="shrink-0 text-[12px] text-text-tertiary">{end}</div> : null}
    </div>
  );
}

export function Quiet({ children }: { children: ReactNode }) {
  return <p className="text-[13px] leading-relaxed text-text-secondary">{children}</p>;
}

/** Pill tabs in a rounded tray (the hospital portal's), as links. */
export function PillTabs({ label, tabs, className }: { label: string; tabs: { href: string; text: string; on: boolean }[]; className?: string }) {
  return (
    <nav aria-label={label} className={className}>
      <ul className="flex gap-1 sm:rounded-full sm:border sm:border-hairline sm:bg-fill-subtle sm:p-1">
        {tabs.map((t) => (
          <li key={t.href} className="flex-1 sm:flex-none">
            <Link href={t.href} aria-current={t.on ? "page" : undefined} className={cn("flex min-h-12 items-center justify-center rounded-full px-2 text-center text-[13px] font-medium transition-colors sm:min-h-9 sm:px-4", t.on ? "bg-cyan text-ink" : "text-text-secondary hover:text-text-primary")}>{t.text}</Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Readings over time: the latest value, the change since the one before, and the line. Colour carries no judgement. */
export function TrendCard({ trend, name, when, first, rise }: { trend: Trend; name: string; when: string; first: string; rise?: number }) {
  const change = changeOf(trend);
  const values = trend.points.map((p) => p.value);
  const min = Math.min(...values), span = Math.max(...values) - min || 1;
  const xy = values.map((v, i) => [values.length === 1 ? 50 : (i / (values.length - 1)) * 100, 34 - ((v - min) / span) * 26] as const);
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  return (
    <KitCard rise={rise} className="flex flex-col p-4 sm:p-4" testId="trend">
      <div className="flex items-start justify-between gap-2">
        <h3 className="type-label min-w-0">{name}</h3>
        {change !== null && change !== 0 ? <span className="shrink-0 text-[12px] tabular-nums text-text-secondary" dir="ltr">{change > 0 ? "↑" : "↓"} {Math.abs(change)}</span> : null}
      </div>
      <p className="mt-1.5"><bdi dir="ltr"><span className="text-[26px] font-semibold leading-tight tabular-nums text-text-primary">{trend.latest}</span> <span className="text-[12px] text-text-tertiary">{trend.unit}</span></bdi></p>
      {values.length > 1 ? (
        <svg aria-hidden viewBox="0 0 100 40" preserveAspectRatio="none" className="mt-2 h-12 w-full text-cyan">
          <path d={`${line} L100 40 L0 40 Z`} fill="currentColor" opacity="0.1" />
          <path d={line} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
      ) : null}
      <p className="mt-auto pt-2 text-[12px] text-text-tertiary">{values.length > 1 ? when : `${first} · ${when}`}</p>
    </KitCard>
  );
}
