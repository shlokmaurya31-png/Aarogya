import { consoleOrRedirect } from "@/lib/platform/page";
import { Card } from "@/components/console/ui";
import { Breakdown, Kpi, KpiGrid } from "@/components/console/metrics";
import { MetricChart } from "@/components/console/MetricChart";
import { MetricsScreen, grid2, queryOf } from "@/components/console/screen";
import { parseFilters, parseRange } from "@/lib/platform/metrics/query";
import { filterOptions } from "@/lib/platform/metrics/filters";
import { recordsData } from "@/lib/platform/metrics/screens";

/** Console 2 (§14 f): the document pipeline as metrics only; no document, page or text. */
export default async function Records({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await consoleOrRedirect();
  const q = await searchParams;
  const range = parseRange(q), filters = parseFilters(q);
  const d = await recordsData(range, filters);
  return (
    <MetricsScreen title="Records pipeline" intro="Uploads, OCR, translation and extraction as counts and rates. No document content." path="/console/records" view="records" range={range} filters={filters} query={queryOf(q)} filterOptions={await filterOptions("records")}>
      <KpiGrid><Kpi label="Average processing time" value={(d.avgProcessingSeconds === null ? "—" : `${d.avgProcessingSeconds} s`) as never} /></KpiGrid>
      <div className={grid2}>
        <MetricChart title="Uploads per day" points={d.uploads} kind="bar" />
        <Card title="Uploads by document type"><Breakdown caption="Uploads by type" dim="Type" data={d.byType} /></Card>
        <Card title="OCR outcomes"><Breakdown caption="OCR outcomes" dim="Outcome" data={d.ocr} /></Card>
        <Card title="Translation outcomes"><Breakdown caption="Translation outcomes" dim="Outcome" data={d.translate} /></Card>
        <Card title="Extraction outcomes"><Breakdown caption="Extraction outcomes" dim="Outcome" data={d.extract} /></Card>
        <Card title="Steps by language"><Breakdown caption="Steps by language" dim="Language" data={d.byLanguage} /></Card>
        <Card title="Facts reviewed by patients (confirmed, corrected = conflicts, rejected)"><Breakdown caption="Facts reviewed" dim="Outcome" data={d.reviewed} /></Card>
        <Card title="Failure reasons"><Breakdown caption="Failure reasons" dim="Reason" data={d.failures} /></Card>
      </div>
    </MetricsScreen>
  );
}
