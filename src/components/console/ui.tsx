import type { ReactNode } from "react";

/** Platform console building blocks (server-safe), on the command centre's design tokens (§17). Plain, dense,
 *  accessible: real headings, captions, labels. New screens use ds/ (KpiTile, Section, DataTable, ChartCard). */
export function Page({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <section className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-cc-ink">{title}</h1>
        {intro ? <p className="mt-1 max-w-3xl text-sm text-cc-ink-2">{intro}</p> : null}
      </header>
      {children}
    </section>
  );
}

export function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-lg border border-cc-line bg-cc-surface p-4" aria-label={title}>
      <h2 className="mb-3 break-words text-base font-semibold text-cc-ink">{title}</h2>
      {children}
    </section>
  );
}

export function Stats({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {items.map((i) => (
        <div key={i.label} className="rounded-lg border border-cc-line bg-cc-surface p-3">
          <dt className="text-xs text-cc-ink-2">{i.label}</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums text-cc-ink">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Table({ caption, columns, rows, empty = "Nothing to show." }: { caption: string; columns: string[]; rows: ReactNode[][]; empty?: string }) {
  return (
    // A focusable, labelled region: a wide table scrolls inside it, and a keyboard can scroll it too (axe).
    <div className="overflow-x-auto rounded-lg border border-cc-line bg-cc-surface" tabIndex={0} role="region" aria-label={caption}>
      <table className="min-w-full text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 bg-cc-surface-2 text-xs text-cc-ink-2">
          <tr>{columns.map((c) => <th key={c} scope="col" className="px-3 py-2 font-semibold">{c}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-cc-line">
          {rows.length ? rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="px-3 py-2 align-top text-cc-ink">{c}</td>)}</tr>)
            : <tr><td colSpan={columns.length} className="px-3 py-4 text-cc-ink-2">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

export const when = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().replace("T", " ").slice(0, 16) + " UTC" : "—");
export const yesNo = (b: boolean | null | undefined) => (b ? "Yes" : "No");
export const money = (n: number) => `$${n.toFixed(2)}`;
