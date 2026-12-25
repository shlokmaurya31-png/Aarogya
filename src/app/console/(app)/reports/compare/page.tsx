import Link from "next/link";
import { consoleOrRedirect } from "@/lib/platform/page";
import { getReport } from "@/lib/platform/reports/service";
import { EmptyState, PageHeader, Section } from "@/components/console/ds";
import type { Cell, ReportData } from "@/lib/platform/reports/templates";

/** Command centre §19: two reports of one template side by side: every KPI with its change, and each table's rows. */
const num = (v: Cell | undefined) => (typeof v === "number" ? v : typeof v === "string" && /^[$₹]?-?[\d,.]+%?$/.test(v) ? Number(v.replace(/[^0-9.-]/g, "")) : null);
export default async function Compare({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await consoleOrRedirect();
  const q = await searchParams;
  const [a, b] = await Promise.all([q.a ? getReport(q.a) : null, q.b ? getReport(q.b) : null]);
  if (!a || !b) return (<div className="space-y-5"><PageHeader title="Compare reports" /><EmptyState title="Choose two reports" action={<Link href="/console/reports" className="text-cc-accent underline">Open the archive</Link>}>From a report, use “Compare with the previous”, or “This month against last” on Reports.</EmptyState></div>);
  if (a.template !== b.template) return (<div className="space-y-5"><PageHeader title="Compare reports" /><EmptyState title="These are different kinds of report">Compare two reports of the same template.</EmptyState></div>);
  const label = (d: ReportData) => d.subtitle;
  return (
    <div className="space-y-5" data-testid="report-compare">
      <PageHeader title={`Compare: ${a.data.title}`} intro={`${label(a.data)} (v${a.version}) against ${label(b.data)} (v${b.version}). Suppressed values ("<5") are compared only when both sides are 5 or more.`} />
      {b.data.sections.map((s, i) => {
        const other = a.data.sections.find((x) => x.title === s.title && x.kind === s.kind);
        if (s.kind === "kpis") return (
          <Section key={i} title={s.title}>
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={s.title}><table className="min-w-full text-sm"><caption className="sr-only">{s.title}</caption>
              <thead className="text-xs text-cc-ink-2"><tr><th scope="col" className="py-1 text-left">Measure</th><th scope="col" className="py-1 text-right">{label(a.data)}</th><th scope="col" className="py-1 text-right">{label(b.data)}</th><th scope="col" className="py-1 text-right">Change</th></tr></thead>
              <tbody className="divide-y divide-cc-line">{s.items.map((k) => {
                const ov = other?.kind === "kpis" ? other.items.find((x) => x.label === k.label)?.value : undefined;
                const x = num(ov), y = num(k.value);
                const ch = x !== null && y !== null && x !== 0 ? Math.round(((y - x) / Math.abs(x)) * 1000) / 10 : null;
                return <tr key={k.label}><td className="py-1">{k.label}</td><td className="cc-num py-1 text-right">{ov === undefined || ov === null ? "—" : String(ov)}</td><td className="cc-num py-1 text-right">{k.value === null ? "—" : String(k.value)}</td><td className={`cc-num py-1 text-right ${ch === null ? "" : ch >= 0 ? "text-cc-good" : "text-cc-bad"}`}>{ch === null ? "—" : `${ch >= 0 ? "+" : ""}${ch}%`}</td></tr>;
              })}</tbody></table></div>
          </Section>
        );
        if (s.kind === "table") return (
          <Section key={i} title={s.title} description="Each row: this report, then the earlier one">
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={s.title}><table className="min-w-full text-[13px]"><caption className="sr-only">{s.title}</caption>
              <thead className="text-xs text-cc-ink-2"><tr>{s.columns.map((c) => <th key={c} scope="col" className="px-2 py-1 text-left">{c}</th>)}</tr></thead>
              <tbody className="divide-y divide-cc-line">{s.rows.map((r, j) => {
                const o = other?.kind === "table" ? other.rows.find((x) => x[0] === r[0]) : undefined;
                return <tr key={j}>{r.map((c, k) => <td key={k} className="px-2 py-1 align-top">{c === null ? "—" : String(c)}{k > 0 && o && o[k] !== c ? <span className="block text-xs text-cc-ink-3">was {o[k] === null ? "—" : String(o[k])}</span> : null}</td>)}</tr>;
              })}</tbody></table></div>
          </Section>
        );
        return null;
      })}
    </div>
  );
}
