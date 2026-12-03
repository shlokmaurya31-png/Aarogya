import type { ReactNode } from "react";

/** Platform console building blocks (server-safe). Plain, dense, accessible: real headings, captions, labels. */
export function Page({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <section className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-50">{title}</h1>
        {intro ? <p className="mt-1 max-w-3xl text-sm text-slate-600 dark:text-slate-300">{intro}</p> : null}
      </header>
      {children}
    </section>
  );
}

export function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900" aria-label={title}>
      <h2 className="mb-3 break-words text-sm font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">{title}</h2>
      {children}
    </section>
  );
}

export function Stats({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {items.map((i) => (
        <div key={i.label} className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
          <dt className="text-xs text-slate-600 dark:text-slate-300">{i.label}</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Table({ caption, columns, rows, empty = "Nothing to show." }: { caption: string; columns: string[]; rows: ReactNode[][]; empty?: string }) {
  return (
    // A focusable, labelled region: a wide table scrolls inside it, and a keyboard can scroll it too (axe).
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900" tabIndex={0} role="region" aria-label={caption}>
      <table className="min-w-full text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-slate-50 text-xs uppercase text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          <tr>{columns.map((c) => <th key={c} scope="col" className="px-3 py-2 font-semibold">{c}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.length ? rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="px-3 py-2 align-top text-slate-800 dark:text-slate-100">{c}</td>)}</tr>)
            : <tr><td colSpan={columns.length} className="px-3 py-4 text-slate-600 dark:text-slate-300">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

export const when = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().replace("T", " ").slice(0, 16) + " UTC" : "—");
export const yesNo = (b: boolean | null | undefined) => (b ? "Yes" : "No");
export const money = (n: number) => `$${n.toFixed(2)}`;
