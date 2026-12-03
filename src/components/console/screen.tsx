import type { ReactNode } from "react";
import { Page } from "./ui";
import { RangeBar } from "./metrics";
import { ExportCsv } from "./ExportCsv";
import type { Filters, Range } from "@/lib/platform/metrics/query";

/** Console 2: a metrics screen's frame (title, range bar, export of exactly this view). */
export function MetricsScreen({ title, intro, path, view, range, filters, query, filterOptions, children }: { title: string; intro: string; path: string; view?: string; range: Range; filters: Filters; query: string; filterOptions?: Parameters<typeof RangeBar>[0]["filterOptions"]; children: ReactNode }) {
  return (
    <Page title={title} intro={intro}>
      <RangeBar path={path} range={range} filters={filters} filterOptions={filterOptions} />
      {view ? <div className="flex justify-end"><ExportCsv view={view} query={query} /></div> : null}
      {children}
    </Page>
  );
}
export const queryOf = (q: Record<string, string | string[] | undefined>) => new URLSearchParams(Object.entries(q).filter(([, v]) => typeof v === "string") as [string, string][]).toString();
export const grid2 = "grid gap-4 lg:grid-cols-2";
