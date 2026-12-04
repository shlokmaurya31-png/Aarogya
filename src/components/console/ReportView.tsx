import type { ReportData } from "@/lib/platform/reports/templates";
import { ChartCard } from "./ds/ChartCard";

/** Command centre §19: a stored report, print-ready (A4 on print: one column, no chrome, sections kept whole). */
const show = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : typeof v === "number" ? v.toLocaleString("en-IN") : String(v));
export function ReportView({ d, meta }: { d: ReportData; meta: { template: string; version: number; generatedAt: string; scheduled: boolean } }) {
  return (
    <article className="cc-print-page mx-auto max-w-4xl space-y-6 rounded-lg border border-cc-line bg-cc-surface p-6 print:max-w-none" data-testid="report">
      <header className="border-b border-cc-line pb-4">
        <p className="text-xs font-semibold uppercase tracking-wider text-cc-accent">Aarogya · internal report</p>
        <h1 className="mt-1 text-2xl font-semibold text-cc-ink">{d.title}</h1>
        <p className="mt-1 text-sm text-cc-ink-2">{d.subtitle} · {meta.template} v{meta.version} · generated {meta.generatedAt.slice(0, 16).replace("T", " ")} UTC{meta.scheduled ? " · scheduled" : ""}</p>
        <p className="mt-1 text-xs text-cc-ink-3">Aggregates only. Counts from 1 to 4 show as &lt;5; a rate or average needs 5 or more behind it.</p>
      </header>
      {d.sections.map((s, i) => (
        <section key={i} className="cc-avoid-break" aria-label={s.title}>
          <h2 className="mb-2 text-base font-semibold text-cc-ink">{s.title}</h2>
          {s.kind === "text" ? <p className="text-sm text-cc-ink">{s.text}</p>
            : s.kind === "kpis" ? (
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">{s.items.map((k) => (
                <div key={k.label} className="rounded-md border border-cc-line p-3"><dt className="text-xs text-cc-ink-2">{k.label}</dt><dd className="cc-num text-xl font-semibold text-cc-ink" data-suppressed={k.value === "<5" ? "true" : undefined}>{show(k.value)}</dd>
                  {k.prev !== undefined || k.note ? <dd className="text-xs text-cc-ink-3">{k.note ?? `before ${show(k.prev)}`}</dd> : null}</div>
              ))}</dl>
            ) : s.kind === "chart" ? <ChartCard title={s.title} data={s.points} series={[{ key: "value", label: s.title }]} kind="bar" height={180} />
            : (
              <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={s.title}>
                <table className="min-w-full text-left text-[13px]"><caption className="sr-only">{s.title}</caption>
                  <thead className="bg-cc-surface-2 text-xs text-cc-ink-2"><tr>{s.columns.map((c) => <th key={c} scope="col" className="px-2 py-1.5 font-semibold">{c}</th>)}</tr></thead>
                  <tbody className="divide-y divide-cc-line">{s.rows.length ? s.rows.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k} className={`px-2 py-1 text-cc-ink ${typeof c === "number" || c === "<5" ? "cc-num text-right" : ""}`} data-suppressed={c === "<5" ? "true" : undefined}>{show(c)}</td>)}</tr>)
                    : <tr><td colSpan={s.columns.length} className="px-2 py-3 text-cc-ink-2">Nothing in this range.</td></tr>}</tbody>
                </table>
              </div>
            )}
        </section>
      ))}
    </article>
  );
}
