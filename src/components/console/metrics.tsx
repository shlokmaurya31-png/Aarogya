import Link from "next/link";
import type { ReactNode } from "react";
import { RANGES, FILTER_KEYS, type Filters, type Range } from "@/lib/platform/metrics/query";
import type { Shown, ShownCell } from "@/lib/platform/metrics/suppress";

/** Console 2 (§12): the time-range bar, filters, KPI tiles and suppressed breakdowns (server components). */
const qs = (o: Record<string, string | undefined>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v) as [string, string][]).toString();

const FILTER_LABEL: Record<string, string> = { organizationId: "Organisation", facilityId: "Facility", state: "State", city: "City", language: "Language", role: "Role" };

export function RangeBar({ path, range, filters, filterOptions = {} }: { path: string; range: Range; filters: Filters; filterOptions?: Partial<Record<(typeof FILTER_KEYS)[number], { value: string; label: string }[]>> }) {
  const keys = [...Object.keys(RANGES), "custom"] as const;
  const d = (x: Date) => x.toISOString().slice(0, 10);
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-3 text-sm dark:border-slate-700 dark:bg-slate-900" data-testid="range-bar" aria-label="Time range and filters" role="group">
      <nav aria-label="Time range" className="flex flex-wrap gap-1">
        {keys.filter((k) => k !== "custom").map((k) => (
          <Link key={k} href={`${path}?${qs({ ...filters, range: k })}`} aria-current={range.key === k ? "page" : undefined}
            className={`rounded px-2 py-1 ${range.key === k ? "bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900" : "text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"}`}>{k === "today" ? "Today" : k}</Link>
        ))}
      </nav>
      {/* A read-only filter (GET), not an action: labelled as a search region, not as an action form. */}
      <form method="get" action={path} className="flex flex-wrap items-end gap-2" role="search">
        <input type="hidden" name="range" value="custom" />
        <label className="text-xs text-slate-700 dark:text-slate-300">From<input type="date" name="from" defaultValue={d(range.from)} className="ml-1 rounded border border-slate-300 px-1 py-0.5 dark:border-slate-600 dark:bg-slate-800" /></label>
        <label className="text-xs text-slate-700 dark:text-slate-300">To<input type="date" name="to" defaultValue={d(range.to)} className="ml-1 rounded border border-slate-300 px-1 py-0.5 dark:border-slate-600 dark:bg-slate-800" /></label>
        {Object.entries(filterOptions).map(([k, opts]) => (
          <label key={k} className="text-xs text-slate-700 dark:text-slate-300">{FILTER_LABEL[k] ?? k}
            <select name={k} defaultValue={filters[k as keyof Filters] ?? ""} className="ml-1 rounded border border-slate-300 px-1 py-0.5 dark:border-slate-600 dark:bg-slate-800">
              <option value="">All</option>{opts!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
        ))}
        <button className="rounded bg-slate-800 px-2 py-1 text-xs text-white dark:bg-slate-200 dark:text-slate-900">Apply</button>
      </form>
      <p className="ml-auto text-xs text-slate-600 dark:text-slate-300">{range.label} · compared with the {range.days} day{range.days === 1 ? "" : "s"} before</p>
    </div>
  );
}

export function fmt(v: Shown, unit?: "usd"): string {
  if (typeof v !== "number") return v;
  return unit === "usd" ? `$${(v / 1_000_000).toFixed(2)}` : v.toLocaleString("en-IN");
}

export function Kpi({ label, value, prev, change, href, unit, testId }: { label: string; value: Shown; prev?: Shown; change?: number | null; href?: string; unit?: "usd"; testId?: string }) {
  // A term and its values (dt, dd) directly in their group; the drill-down link sits inside the term.
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900" data-testid={testId}>
      <dt className="text-xs text-slate-600 dark:text-slate-300">{href ? <Link href={href} className="underline-offset-2 hover:underline">{label}</Link> : label}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">{fmt(value, unit)}</dd>
      {prev !== undefined ? <dd className="text-xs text-slate-600 dark:text-slate-300">before: {fmt(prev, unit)}{change !== null && change !== undefined ? <span className={change >= 0 ? " text-emerald-800 dark:text-emerald-300" : " text-red-800 dark:text-red-300"}> ({change >= 0 ? "+" : ""}{change}%)</span> : null}</dd> : null}
    </div>
  );
}

export function KpiGrid({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">{children}</dl>;
}

/** A suppressed breakdown as a table; "<5" where small. */
export function Breakdown({ caption, dim, data, unit, link }: { caption: string; dim: string; data: { cells: ShownCell[]; total: Shown }; unit?: "usd"; link?: (key: string) => string | null }) {
  const withSum = data.cells.some((c) => c.sum !== undefined && c.sum !== 0);
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900" data-testid={`breakdown-${caption.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`} tabIndex={0} role="region" aria-label={caption}>
      <table className="min-w-full text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-slate-50 text-xs uppercase text-slate-600 dark:bg-slate-800 dark:text-slate-300"><tr><th scope="col" className="px-3 py-2">{dim}</th><th scope="col" className="px-3 py-2 text-right">Count</th>{withSum ? <th scope="col" className="px-3 py-2 text-right">{unit === "usd" ? "Cost" : "Sum"}</th> : null}</tr></thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {data.cells.length ? data.cells.map((c) => { const href = link?.(c.key); return (
            <tr key={c.key}><td className="px-3 py-1.5 text-slate-800 dark:text-slate-100">{href ? <Link href={href} className="underline">{c.key}</Link> : c.key}</td><td className="px-3 py-1.5 text-right tabular-nums" data-suppressed={c.suppressed ? "true" : undefined}>{fmt(c.value)}</td>{withSum ? <td className="px-3 py-1.5 text-right tabular-nums">{c.sum === undefined ? "—" : fmt(c.sum, unit)}</td> : null}</tr>
          ); }) : <tr><td colSpan={3} className="px-3 py-3 text-slate-600 dark:text-slate-300">No data in this range.</td></tr>}
          <tr className="font-semibold"><td className="px-3 py-1.5">Total</td><td className="px-3 py-1.5 text-right tabular-nums">{fmt(data.total)}</td>{withSum ? <td /> : null}</tr>
        </tbody>
      </table>
    </div>
  );
}
