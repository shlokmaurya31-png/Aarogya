import { consoleOrRedirect } from "@/lib/platform/page";
import { Card } from "@/components/console/ui";
import { Breakdown, Kpi, KpiGrid } from "@/components/console/metrics";
import { MetricChart } from "@/components/console/MetricChart";
import { MetricsScreen, grid2, queryOf } from "@/components/console/screen";
import { parseFilters, parseRange } from "@/lib/platform/metrics/query";
import { filterOptions } from "@/lib/platform/metrics/filters";
import { doctorsData } from "@/lib/platform/metrics/screens";

/** Console 2 (§14 e): the doctor network as metrics (the verification queue itself stays on Doctors). */
export default async function Network({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await consoleOrRedirect();
  const q = await searchParams;
  const range = parseRange(q), filters = parseFilters(q);
  const d = await doctorsData(range, filters);
  return (
    <MetricsScreen title="Doctors and network" intro="Verified doctors by specialty, language and state; the queue's ageing; bookings and no-shows; directory searches that found nobody (specialty, language and city only)." path="/console/network" view="doctors" range={range} filters={filters} query={queryOf(q)} filterOptions={await filterOptions("network")}>
      <KpiGrid>
        <Kpi label="Bookings" value={d.bookingsTotal.value} prev={d.bookingsTotal.prev} change={d.bookingsTotal.change} />
        <Kpi label="No-shows" value={d.noShows.value} prev={d.noShows.prev} change={d.noShows.change} />
      </KpiGrid>
      <div className={grid2}>
        <Card title="Verification queue by age"><Breakdown caption="Queue by age" dim="Waiting" data={d.queue} /></Card>
        <Card title="Profile completeness (listed)"><Breakdown caption="Completeness" dim="Profile" data={d.completeness} /></Card>
        <Card title="By specialty"><Breakdown caption="Doctors by specialty" dim="Specialty" data={d.bySpecialty} /></Card>
        <Card title="By state (from pincode)"><Breakdown caption="Doctors by state" dim="State" data={d.byState} /></Card>
        <Card title="By language"><Breakdown caption="Doctors by language" dim="Language" data={d.byLanguage} /></Card>
        <MetricChart title="Bookings per day" points={d.bookings} kind="bar" />
        <Card title="Providers by kind"><Breakdown caption="Providers by kind" dim="Kind" data={d.providersByKind} /></Card>
        <Card title="Clinics by state"><Breakdown caption="Clinics by state" dim="State" data={d.clinicsByState} /></Card>
        <Card title="Clinic activity in range (visits, prescriptions, receipts, messages)"><Breakdown caption="Clinic activity" dim="Activity" data={d.clinicActivity} /></Card>
        <Card title="Lab activity in range (orders by source, reports, critical values, home collections)"><Breakdown caption="Lab activity" dim="Activity" data={d.labActivity} /></Card>
        <Card title="Top gaps: searches that found nobody (specialty · language)"><Breakdown caption="Top directory gaps" dim="Specialty · language" data={d.topGaps} /></Card>
        <Card title="No-result searches by specialty"><Breakdown caption="No-result by specialty" dim="Specialty" data={d.noResultBySpecialty} /></Card>
        <Card title="No-result searches by city"><Breakdown caption="No-result by city" dim="City" data={d.noResultByCity} /></Card>
      </div>
    </MetricsScreen>
  );
}
