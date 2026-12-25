import { consoleOrRedirect } from "@/lib/platform/page";
import { parseFilters, parseRange } from "@/lib/platform/metrics/query";
import { filterOptions } from "@/lib/platform/metrics/filters";
import { patientPlatformData } from "@/lib/platform/metrics/screensCc";
import { annotations } from "@/lib/platform/annotations";
import { PageHeader, Grid, KpiRow, KpiTile, Section } from "@/components/console/ds";
import { ChartCard } from "@/components/console/ds/ChartCard";
import { Breakdown, RangeBar } from "@/components/console/metrics";
import { ExportCsv } from "@/components/console/ExportCsv";
import { queryOf } from "@/components/console/screen";

/** Command centre §18.2: the patient platform as aggregates only: never a person, never a record, never a consent's
 *  contents (consents and shares by category and status, as counts). Every number is suppressed (§11). */
export default async function PatientPlatform({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await consoleOrRedirect();
  const q = await searchParams;
  const range = parseRange(q), filters = parseFilters(q), query = queryOf(q);
  const [d, opts, notes] = await Promise.all([patientPlatformData(range, filters), filterOptions("patientPlatform"), annotations(range)]);
  const v = (x: number | string | null) => x;
  return (
    <div className="space-y-5">
      <PageHeader title="Patient platform" intro="Sign-ups by source and language, verification and linking, uploads and confirmations, shares and consents (counts by category, never contents), households and proxies, bookings, Scan and Share check-ins, and data-subject requests with their ageing." actions={<ExportCsv view="patient-platform" query={query} />} />
      <RangeBar path="/console/patient-platform" range={range} filters={filters} filterOptions={opts} />
      <KpiRow label="Patient platform key figures">
        <KpiTile label="Sign-ups" value={v(d.source.total)} testId="pp-signups" />
        <KpiTile label="Linking success" value={v(d.linkSuccess)} unit="pct" hint="links active ÷ links made" />
        <KpiTile label="Records uploaded" value={v(d.uploads.value)} prev={v(d.uploads.prev)} change={d.uploads.change} href="/console/records" />
        <KpiTile label="Facts confirmed" value={v(d.confirmed.value)} prev={v(d.confirmed.prev)} change={d.confirmed.change} hint={d.confirmationRate !== null ? `${d.confirmationRate}${typeof d.confirmationRate === "number" ? "%" : ""} of uploads` : undefined} />
        <KpiTile label="Bookings" value={v(d.bookings.value)} prev={v(d.bookings.prev)} change={d.bookings.change} />
        <KpiTile label="Data-subject requests open" value={v(d.dsr.total)} goodWhen="down" href="/console/compliance" />
      </KpiRow>
      <ChartCard title="Sign-ups per day" data={d.signups} series={[{ key: "value", label: "Sign-ups" }]} annotations={notes} />
      <Grid>
        <Section title="Sign-ups by source"><Breakdown caption="Sign-ups by source" dim="Source" data={d.source} /></Section>
        <Section title="Sign-ups by language"><Breakdown caption="Sign-ups by language" dim="Language" data={d.language} /></Section>
        <Section title="Verification and linking" description="Patient links made in the range, by their status now"><Breakdown caption="Links by status" dim="Status" data={d.links} /></Section>
        <Section title="Scan and Share check-ins"><Breakdown caption="Scan and Share check-ins" dim="Status" data={d.scan} /></Section>
        <Section title="Shares created, by category" description="One count per category on a share; never what was shared"><Breakdown caption="Shares by category" dim="Category" data={d.sharesCreated} /></Section>
        <Section title="Shares created, by kind"><Breakdown caption="Shares by kind" dim="Kind" data={d.sharesByKind} /></Section>
        <Section title="Shares ended"><Breakdown caption="Shares ended" dim="Status" data={d.sharesEnded} /></Section>
        <Section title="Consents decided, by status"><Breakdown caption="Consents by status" dim="Status" data={d.consents} /></Section>
        <Section title="Consents decided, by category"><Breakdown caption="Consents by category" dim="Category" data={d.consentCats} /></Section>
        <Section title="Households and members"><Breakdown caption="Household members" dim="Member type" data={d.households} /></Section>
        <Section title="Proxies"><Breakdown caption="Proxy grants" dim="Status" data={d.proxies} /></Section>
        <Section title="Data-subject requests by age" description="Against the 30-day deadline (account closures today)"><Breakdown caption="Data-subject requests by age" dim="Age" data={d.dsr} /></Section>
      </Grid>
    </div>
  );
}
