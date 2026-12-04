import { consoleOrRedirect } from "@/lib/platform/page";
import { parseFilters, parseRange } from "@/lib/platform/metrics/query";
import { filterOptions } from "@/lib/platform/metrics/filters";
import { revenueData } from "@/lib/platform/revenue";
import { KpiRow, KpiTile, PageHeader, Section, EmptyState } from "@/components/console/ds";
import { DataTable } from "@/components/console/ds/DataTable";
import { RangeBar } from "@/components/console/metrics";
import { ExportCsv } from "@/components/console/ExportCsv";
import { queryOf } from "@/components/console/screen";

/** Security wave 2: revenue (console REVENUE capability: owners and admins only; anyone else gets "not found").
 *  Aarogya's subscription invoices and payments by month and organisation, and hospital billing totals (aggregates,
 *  "<5" suppressed). Never a patient's bill or line item. */
const inr = (v: unknown) => (typeof v === "number" ? `₹${Math.round(v / 100).toLocaleString("en-IN")}` : String(v ?? "—"));
export default async function Revenue({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await consoleOrRedirect("REVENUE");
  const q = await searchParams;
  const range = parseRange(q), filters = parseFilters(q), query = queryOf(q);
  const [d, opts] = await Promise.all([revenueData(range, filters), filterOptions("operations")]);
  const t = d.subscriptions.totals;
  return (
    <div className="space-y-5">
      <PageHeader title="Revenue" intro="Aarogya's subscription invoices and payments, and each hospital's billing totals. Aggregates only: never a patient's bill or line item. Owners and admins only." />
      <RangeBar path="/console/revenue" range={range} filters={filters} filterOptions={opts} />
      <KpiRow label="Revenue key figures">
        <KpiTile label="Subscription invoiced" value={inr(t.invoicedMinor)} testId="rev-invoiced" />
        <KpiTile label="Subscription paid" value={inr(t.paidMinor)} />
        <KpiTile label="Outstanding" value={inr(t.outstandingMinor)} goodWhen="down" />
        <KpiTile label="Hospital bills raised" value={String(d.hospitals.all.billsRaised)} />
        <KpiTile label="Hospital billed" value={inr(d.hospitals.all.billedMinor)} />
        <KpiTile label="Hospital collected" value={inr(d.hospitals.all.collectedMinor)} />
      </KpiRow>
      <Section title="Subscriptions by month" description="Invoices issued (not drafts or voided) and payments received">
        {d.subscriptions.months.length ? <DataTable caption="Subscriptions by month" columns={[{ key: "m", label: "Month" }, { key: "n", label: "Invoices", numeric: true }, { key: "i", label: "Invoiced", numeric: true }, { key: "p", label: "Paid", numeric: true }, { key: "r", label: "Refunded", numeric: true }]}
          rows={d.subscriptions.months.map((x) => ({ id: x.month, cells: { m: x.month, n: x.invoices, i: inr(x.invoicedMinor), p: inr(x.paidMinor), r: inr(x.refundedMinor) } }))} testId="rev-months" />
          : <EmptyState title="No subscription invoices in this range" />}
      </Section>
      <Section title="Subscriptions by organisation">
        {d.subscriptions.organizations.length ? <DataTable caption="Subscriptions by organisation" columns={[{ key: "o", label: "Organisation" }, { key: "n", label: "Invoices", numeric: true }, { key: "i", label: "Invoiced", numeric: true }, { key: "p", label: "Paid", numeric: true }, { key: "x", label: "Outstanding", numeric: true }]}
          rows={d.subscriptions.organizations.map((x) => ({ id: x.organizationId, cells: { o: x.name, n: x.invoices, i: inr(x.invoicedMinor), p: inr(x.paidMinor), x: inr(x.outstandingMinor) } }))} />
          : <EmptyState title="No subscription invoices in this range" />}
      </Section>
      <Section title="Hospital billing totals" description='Bills raised and payments collected per hospital, from the daily rollups; under 5 shows "<5".'>
        {d.hospitals.rows.length ? <DataTable caption="Hospital billing totals" columns={[{ key: "h", label: "Hospital" }, { key: "b", label: "Bills raised", numeric: true }, { key: "i", label: "Billed", numeric: true }, { key: "p", label: "Payments", numeric: true }, { key: "c", label: "Collected", numeric: true }]}
          rows={d.hospitals.rows.map((x) => ({ id: x.key, cells: { h: x.label, b: String(x.billsRaised), i: inr(x.billedMinor), p: String(x.paymentsCollected), c: inr(x.collectedMinor) } }))} testId="rev-hospitals" />
          : <EmptyState title="No hospital billing in this range" />}
      </Section>
      <ExportCsv view="revenue" query={query} />
    </div>
  );
}
