"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Drawer } from "./Overlay";

/**
 * Command centre §17.3: the data table. Sorting (click a header; numbers sort as numbers, "<5" sorts as 0–4), column
 * choice, a density toggle, a sticky header, pagination, and row drill-down in a side drawer (keyboard: Enter on a
 * row). Data arrives already suppressed from the server; the table never sees anything finer.
 */
export type Cell = string | number | null;
export interface Column { key: string; label: string; numeric?: boolean; hidden?: boolean }
export interface Row { id: string; cells: Record<string, Cell>; href?: string; detail?: { label: string; value: Cell }[]; /** The drawer's title (data, not a function: server pages render this table). */ title?: string }

const sortVal = (v: Cell) => (v === null ? -Infinity : v === "<5" ? 2.5 : typeof v === "number" ? v : Number.isFinite(Number(String(v).replace(/[^0-9.-]/g, ""))) && /^[₹$]?-?[\d,.]+%?$/.test(String(v)) ? Number(String(v).replace(/[^0-9.-]/g, "")) : String(v).toLowerCase());
const show = (v: Cell) => (v === null ? "—" : typeof v === "number" ? v.toLocaleString("en-IN") : v);

export function DataTable({ caption, columns, rows, pageSize = 25, empty = "Nothing to show in this range.", testId }: {
  caption: string; columns: Column[]; rows: Row[]; pageSize?: number; empty?: string; testId?: string;
}) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [visible, setVisible] = useState(() => new Set(columns.filter((c) => !c.hidden).map((c) => c.key)));
  const [dense, setDense] = useState(false);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<Row | null>(null);
  const cols = columns.filter((c) => visible.has(c.key));
  const sorted = useMemo(() => {
    if (!sort) return rows;
    return [...rows].sort((a, b) => { const x = sortVal(a.cells[sort.key]), y = sortVal(b.cells[sort.key]); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
  }, [rows, sort]);
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const cur = Math.min(page, pages - 1);
  const shown = sorted.slice(cur * pageSize, cur * pageSize + pageSize);
  const pad = dense ? "px-3 py-1" : "px-3 py-2";
  const drillable = rows.some((r) => r.detail || r.href);
  return (
    <div data-testid={testId} className="space-y-2">
      <div className="cc-noprint flex flex-wrap items-center justify-end gap-2 text-xs">
        <details className="relative">
          <summary className="cursor-pointer rounded-md border border-cc-line px-2 py-1 text-cc-ink-2">Columns</summary>
          <fieldset className="absolute right-0 z-20 mt-1 w-56 rounded-md border border-cc-line bg-cc-surface p-2 shadow">
            <legend className="sr-only">Columns shown</legend>
            {columns.map((c) => (
              <label key={c.key} className="flex items-center gap-2 py-0.5 text-cc-ink">
                <input type="checkbox" checked={visible.has(c.key)} disabled={visible.size === 1 && visible.has(c.key)}
                  onChange={() => setVisible((v) => { const n = new Set(v); if (n.has(c.key)) n.delete(c.key); else n.add(c.key); return n; })} />{c.label}
              </label>
            ))}
          </fieldset>
        </details>
        <button type="button" aria-pressed={dense} onClick={() => setDense(!dense)} className="rounded-md border border-cc-line px-2 py-1 text-cc-ink-2">{dense ? "Comfortable" : "Compact"}</button>
      </div>
      <div className="relative max-h-[32rem] overflow-auto rounded-lg border border-cc-line bg-cc-surface" tabIndex={0} role="region" aria-label={caption}>
        <table className="min-w-full text-left text-[13px]">
          <caption className="sr-only">{caption}</caption>
          <thead className="sticky top-0 z-10 bg-cc-surface-2 text-xs text-cc-ink-2">
            <tr>{cols.map((c) => (
              <th key={c.key} scope="col" aria-sort={sort?.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : "none"} className={`${pad} font-semibold ${c.numeric ? "text-right" : ""}`}>
                <button type="button" className="inline-flex items-center gap-1 hover:text-cc-ink" onClick={() => { setSort((s) => (s?.key === c.key ? (s.dir === 1 ? { key: c.key, dir: -1 } : null) : { key: c.key, dir: 1 })); setPage(0); }}>
                  {c.label}<span aria-hidden className="text-cc-ink-3">{sort?.key === c.key ? (sort.dir === 1 ? "↑" : "↓") : "↕"}</span>
                </button>
              </th>
            ))}{drillable ? <th scope="col" className={pad}><span className="sr-only">Details</span></th> : null}</tr>
          </thead>
          <tbody className="divide-y divide-cc-line">
            {shown.length ? shown.map((r) => (
              <tr key={r.id} className="hover:bg-cc-surface-2">
                {cols.map((c, i) => (
                  <td key={c.key} data-suppressed={r.cells[c.key] === "<5" ? "true" : undefined} className={`${pad} align-top text-cc-ink ${c.numeric ? "cc-num text-right" : ""}`}>
                    {i === 0 && r.href ? <Link href={r.href} className="font-medium text-cc-accent underline-offset-2 hover:underline">{show(r.cells[c.key])}</Link> : show(r.cells[c.key])}
                  </td>
                ))}
                {drillable ? <td className={`${pad} text-right`}>{r.detail ? <button type="button" onClick={() => setOpen(r)} className="rounded px-1.5 py-0.5 text-xs text-cc-accent hover:bg-cc-accent-tint">Details<span className="sr-only"> for {String(r.cells[cols[0]?.key] ?? r.id)}</span></button> : null}</td> : null}
              </tr>
            )) : <tr><td colSpan={cols.length + (drillable ? 1 : 0)} className="px-3 py-6 text-center text-cc-ink-2">{empty}</td></tr>}
          </tbody>
        </table>
      </div>
      {pages > 1 ? (
        <nav aria-label={`${caption}: pages`} className="cc-noprint flex items-center justify-end gap-2 text-xs text-cc-ink-2">
          <span>{cur * pageSize + 1}–{Math.min(sorted.length, (cur + 1) * pageSize)} of {sorted.length}</span>
          <button type="button" disabled={cur === 0} onClick={() => setPage(cur - 1)} className="rounded-md border border-cc-line px-2 py-1 disabled:opacity-50">Previous</button>
          <button type="button" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)} className="rounded-md border border-cc-line px-2 py-1 disabled:opacity-50">Next</button>
        </nav>
      ) : null}
      <Drawer open={!!open} onClose={() => setOpen(null)} title={open ? (open.title ?? String(open.cells[columns[0].key] ?? "Details")) : ""} testId="row-drawer">
        {open ? (
          <dl className="space-y-2 text-sm">
            {(open.detail ?? []).map((d) => <div key={d.label} className="flex justify-between gap-3 border-b border-cc-line py-1"><dt className="text-cc-ink-2">{d.label}</dt><dd className="cc-num text-right text-cc-ink">{show(d.value)}</dd></div>)}
            {open.href ? <p className="pt-2"><Link href={open.href} className="text-cc-accent underline">Open the full page</Link></p> : null}
          </dl>
        ) : null}
      </Drawer>
    </div>
  );
}
