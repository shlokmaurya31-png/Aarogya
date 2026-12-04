"use client";
import { useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

/**
 * Command centre §17.3: the chart card. One look everywhere: the cc series colours (each also a dash pattern, so
 * colour is never the only cue), hover details, an optional comparison overlay (the previous period, dashed), and
 * annotations for deploys and incidents. A "Table" toggle shows exactly the same (already suppressed) values: a "<5"
 * point is a gap in the chart and "<5" in the table.
 */
export type ChartValue = number | "<5" | null;
export interface ChartSeries { key: string; label: string; compare?: boolean }
export interface Annotation { t: string; label: string; kind: "deploy" | "incident" }
const COLORS = ["var(--cc-s1)", "var(--cc-s2)", "var(--cc-s3)", "var(--cc-s4)", "var(--cc-s5)", "var(--cc-s6)"];
const DASH = [undefined, "6 3", "2 2", "8 3 2 3", "4 4", "1 3"];

export function ChartCard({ title, description, data, series, kind = "line", unit, annotations = [], testId, height = 220 }: {
  title: string; description?: string; data: ({ t: string } & Record<string, ChartValue | string>)[]; series: ChartSeries[];
  kind?: "line" | "bar" | "stacked" | "area"; unit?: "usd" | "inr" | "pct" | "min"; annotations?: Annotation[]; testId?: string; height?: number;
}) {
  const [table, setTable] = useState(false);
  const scale = (v: ChartValue | string) => (typeof v !== "number" ? null : unit === "usd" ? v / 1_000_000 : unit === "inr" ? v / 100 : v);
  const plot = data.map((d) => ({ t: d.t.length === 10 ? d.t.slice(5) : d.t, full: d.t, ...Object.fromEntries(series.map((s) => [s.key, scale(d[s.key])])) }));
  const fmt = (v: unknown) => (typeof v !== "number" ? "—" : unit === "usd" ? `$${v.toFixed(2)}` : unit === "inr" ? `₹${Math.round(v).toLocaleString("en-IN")}` : unit === "pct" ? `${v.toFixed(1)}%` : unit === "min" ? `${v.toFixed(1)} min` : v.toLocaleString("en-IN"));
  const cellText = (v: ChartValue | string) => (v === null || v === undefined ? "—" : v === "<5" ? "<5" : typeof v === "number" ? fmt(scale(v)) : String(v));
  const hasData = data.some((d) => series.some((s) => d[s.key] !== null && d[s.key] !== undefined && d[s.key] !== 0));
  const axis = { stroke: "var(--cc-ink-3)", fontSize: 11, tickLine: false };
  const common = (
    <>
      <CartesianGrid strokeDasharray="3 3" stroke="var(--cc-line)" vertical={false} />
      <XAxis dataKey="t" {...axis} minTickGap={16} />
      <YAxis {...axis} width={44} tickFormatter={(v) => (unit === "usd" ? `$${v}` : unit === "pct" ? `${v}%` : Number(v).toLocaleString("en-IN", { notation: "compact" }))} />
      <Tooltip formatter={(v, name) => [fmt(v), String(name)]} labelFormatter={(_l, p) => String((p?.[0]?.payload as { full?: string })?.full ?? _l)}
        contentStyle={{ background: "var(--cc-surface)", border: "1px solid var(--cc-line)", color: "var(--cc-ink)", fontSize: 12 }} />
      {series.length > 1 ? <Legend wrapperStyle={{ fontSize: 12, color: "var(--cc-ink-2)" }} /> : null}
      {annotations.map((a) => <ReferenceLine key={`${a.kind}${a.t}${a.label}`} x={a.t.length === 10 ? a.t.slice(5) : a.t} stroke={a.kind === "incident" ? "var(--cc-bad)" : "var(--cc-ink-3)"} strokeDasharray="4 3" label={{ value: a.kind === "incident" ? "⚑" : "▲", position: "top", fill: a.kind === "incident" ? "var(--cc-bad)" : "var(--cc-ink-3)", fontSize: 11 }} />)}
    </>
  );
  return (
    <figure data-testid={testId} aria-label={title} className="cc-avoid-break min-w-0 rounded-lg border border-cc-line bg-cc-surface p-4">
      <figcaption className="mb-2 flex flex-wrap items-start justify-between gap-2">
        <span className="min-w-0 break-words"><span className="block text-sm font-semibold text-cc-ink">{title}</span>{description ? <span className="block text-xs text-cc-ink-3">{description}</span> : null}</span>
        <button type="button" onClick={() => setTable(!table)} aria-pressed={table} className="cc-noprint shrink-0 rounded-md border border-cc-line px-2 py-0.5 text-xs text-cc-ink-2 hover:bg-cc-surface-2">{table ? "Chart" : "Table"}</button>
      </figcaption>
      {table || !hasData ? (
        !hasData && !table ? <p className="py-8 text-center text-sm text-cc-ink-2" data-state="empty">No data in this range.</p> : (
          <div className="max-h-72 overflow-auto" tabIndex={0} role="region" aria-label={`${title}: table`}>
            <table className="w-full text-[13px]"><caption className="sr-only">{title}</caption>
              <thead className="sticky top-0 bg-cc-surface text-xs text-cc-ink-2"><tr><th scope="col" className="py-1 text-left">When</th>{series.map((s) => <th key={s.key} scope="col" className="py-1 text-right">{s.label}</th>)}</tr></thead>
              <tbody className="divide-y divide-cc-line">{data.map((d) => <tr key={d.t}><td className="py-1 text-cc-ink-2">{d.t}</td>{series.map((s) => <td key={s.key} className="cc-num py-1 text-right text-cc-ink" data-suppressed={d[s.key] === "<5" ? "true" : undefined}>{cellText(d[s.key])}</td>)}</tr>)}</tbody>
            </table>
            {annotations.length ? <p className="mt-2 text-xs text-cc-ink-3">Annotations: {annotations.map((a) => `${a.t} ${a.kind} ${a.label}`).join(" · ")}</p> : null}
          </div>
        )
      ) : (
        <div style={{ height }} role="img" aria-label={`${title}: ${series.map((s) => s.label).join(", ")}, ${data.length} points. Use the Table button for the values.`}>
          <ResponsiveContainer width="100%" height="100%">
            {kind === "bar" || kind === "stacked" ? (
              <BarChart data={plot}>{common}{series.map((s, i) => <Bar key={s.key} dataKey={s.key} name={s.label} stackId={kind === "stacked" ? "a" : undefined} fill={COLORS[i % 6]} fillOpacity={s.compare ? 0.45 : 1} isAnimationActive={false} />)}</BarChart>
            ) : kind === "area" ? (
              <AreaChart data={plot}>{common}{series.map((s, i) => <Area key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={COLORS[i % 6]} fill={COLORS[i % 6]} fillOpacity={0.15} strokeDasharray={s.compare ? "5 4" : DASH[i % 6]} connectNulls={false} isAnimationActive={false} />)}</AreaChart>
            ) : (
              <LineChart data={plot}>{common}{series.map((s, i) => <Line key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.compare ? COLORS[0] : COLORS[i % 6]} strokeOpacity={s.compare ? 0.6 : 1} strokeDasharray={s.compare ? "5 4" : DASH[i % 6]} dot={false} strokeWidth={2} connectNulls={false} isAnimationActive={false} />)}</LineChart>
            )}
          </ResponsiveContainer>
        </div>
      )}
    </figure>
  );
}
