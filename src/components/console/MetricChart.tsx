"use client";
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

/**
 * Console 2 (§12): a chart of an already-suppressed series, with a table toggle showing the same data. A "<5" point
 * is drawn as missing (a gap) and listed as "<5" in the table.
 */
type Point = { t: string; value: number | "<5"; sum?: number | "<5" };
export function MetricChart({ title, points, kind = "line", unit }: { title: string; points: Point[]; kind?: "line" | "bar"; unit?: "usd" }) {
  const [table, setTable] = useState(false);
  const data = points.map((p) => ({ t: p.t.slice(5), v: typeof p.value === "number" ? (unit === "usd" ? (typeof p.sum === "number" ? p.sum / 1_000_000 : null) : p.value) : null }));
  return (
    <figure className="min-w-0 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900" aria-label={title}>
      <figcaption className="mb-2 flex items-start justify-between gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
        <span className="min-w-0 break-words">{title}</span>
        <button type="button" onClick={() => setTable(!table)} className="shrink-0 rounded border border-slate-300 px-2 py-0.5 text-xs font-normal dark:border-slate-600" aria-pressed={table}>{table ? "Chart" : "Table"}</button>
      </figcaption>
      {table ? (
        <table className="w-full text-sm"><caption className="sr-only">{title}</caption>
          <thead><tr><th scope="col" className="text-left">Day</th><th scope="col" className="text-right">{unit === "usd" ? "Cost" : "Value"}</th></tr></thead>
          <tbody>{points.map((p) => <tr key={p.t}><td>{p.t}</td><td className="text-right tabular-nums">{unit === "usd" ? (typeof p.sum === "number" ? `$${(p.sum / 1_000_000).toFixed(2)}` : String(p.sum ?? "—")) : String(p.value)}</td></tr>)}</tbody>
        </table>
      ) : (
        <div className="h-48 w-full" role="img" aria-label={`${title}: ${points.length} days`}>
          <ResponsiveContainer width="100%" height="100%">
            {kind === "bar" ? (
              <BarChart data={data}><CartesianGrid strokeDasharray="3 3" opacity={0.3} /><XAxis dataKey="t" fontSize={11} /><YAxis fontSize={11} width={40} /><Tooltip /><Bar dataKey="v" fill="#0e7490" /></BarChart>
            ) : (
              <LineChart data={data}><CartesianGrid strokeDasharray="3 3" opacity={0.3} /><XAxis dataKey="t" fontSize={11} /><YAxis fontSize={11} width={40} /><Tooltip /><Line type="monotone" dataKey="v" stroke="#0e7490" dot={false} connectNulls={false} /></LineChart>
            )}
          </ResponsiveContainer>
        </div>
      )}
    </figure>
  );
}
