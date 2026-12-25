import { consoleOrRedirect } from "@/lib/platform/page";
import { PageHeader } from "@/components/console/ds";
import { RangeBar } from "@/components/console/metrics";
import { ExportCsv } from "@/components/console/ExportCsv";
import { Dashboard } from "@/components/console/Dashboard";
import { LiveRefresh } from "@/components/console/shell/LiveRefresh";
import { renderTiles } from "@/components/console/tiles";
import { parseFilters, parseRange } from "@/lib/platform/metrics/query";
import { filterOptions } from "@/lib/platform/metrics/filters";
import { getPrefs } from "@/lib/platform/prefs";
import { DEFAULT_LAYOUT, TILES } from "@/lib/platform/tiles";
import { when } from "@/components/console/ui";

/** Command centre §17.4: the owner's home dashboard: any tile or chart from any area, pinned, arranged and sized per
 *  member (the default is the Console 2 overview). Near-live: refreshes every 30 seconds unless paused. */
export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await consoleOrRedirect();
  const q = await searchParams;
  const range = parseRange(q), filters = parseFilters(q);
  const query = new URLSearchParams(Object.entries(q).filter(([k, x]) => typeof x === "string" && k !== "edit") as [string, string][]).toString();
  const link = (p: string) => `${p}${query ? `?${query}` : ""}`;
  const layout = ((await getPrefs(me.userId)).layout ?? DEFAULT_LAYOUT).filter((l) => TILES.some((t) => t.id === l.id));
  const [nodes, opts] = await Promise.all([renderTiles(layout.map((l) => l.id), { range, filters, link }), filterOptions("overview")]);
  const renderedAt = new Date().toISOString();
  return (
    <div className="space-y-5">
      <PageHeader title="Home" intro="The whole platform at a glance. Patients and doctors appear only as suppressed aggregates; every tile opens its detail. Pin, arrange and resize anything from any area with Customise."
        actions={<><LiveRefresh renderedAt={renderedAt} /><ExportCsv view="overview" query={query} /></>} />
      <RangeBar path="/console" range={range} filters={filters} filterOptions={opts} />
      <Dashboard startEditing={q.edit === "1"}
        tiles={layout.map((l) => ({ id: l.id, size: l.size, title: TILES.find((t) => t.id === l.id)!.title, node: nodes[l.id] }))}
        catalogue={TILES.map((t) => ({ id: t.id, title: t.title, area: t.area, size: t.size }))} />
      <p className="text-xs text-cc-ink-3">Rendered {when(renderedAt)}; the rollups refresh hourly.</p>
    </div>
  );
}
