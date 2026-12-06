import { prisma } from "@/lib/db";
import type { Filters, Range } from "./metrics/query";
import { hospitalBillingData } from "./metrics/screensCc";

/**
 * Security wave 2: the console's Revenue screen (REVENUE capability: owners and admins). Two things only:
 *
 *   - Aarogya's own subscription billing: what each customer organisation was invoiced and paid (company numbers, not
 *     suppressed, like cost and pipeline: §11), by month and by organisation;
 *   - hospital-level billing totals: bills raised and payments collected per hospital, counts and sums, "<5"
 *     suppressed (from the daily rollups).
 *
 * Never a patient's bill, an invoice line, an invoice id or anything per patient: the hospital figures come only from
 * the rollups (no ids in them), and the subscription figures only from the organisation-level SaaS tables.
 */
export interface SubscriptionMonth { month: string; invoices: number; invoicedMinor: number; paidMinor: number; refundedMinor: number }
export interface SubscriptionOrg { organizationId: string; name: string; invoices: number; invoicedMinor: number; paidMinor: number; outstandingMinor: number }

export async function subscriptionRevenue(r: Range): Promise<{ months: SubscriptionMonth[]; organizations: SubscriptionOrg[]; totals: Omit<SubscriptionMonth, "month"> & { outstandingMinor: number } }> {
  // Organisation-level SaaS rows only (a few per customer per month): read through the query API and summed here.
  const [invoices, payments] = await Promise.all([
    prisma.billingInvoice.findMany({ where: { issuedAt: { gte: r.from, lte: r.to }, status: { notIn: ["DRAFT", "VOID"] } }, select: { organizationId: true, issuedAt: true, totalMinor: true, amountPaidMinor: true, organization: { select: { name: true } } } }),
    prisma.billingPayment.findMany({ where: { succeededAt: { gte: r.from, lte: r.to }, status: { not: "VOID" } }, select: { succeededAt: true, amountMinor: true, refundedMinor: true } }),
  ]);
  const month = (d: Date) => d.toISOString().slice(0, 7);
  const byMonth = new Map<string, SubscriptionMonth>();
  const m = (k: string) => byMonth.get(k) ?? byMonth.set(k, { month: k, invoices: 0, invoicedMinor: 0, paidMinor: 0, refundedMinor: 0 }).get(k)!;
  for (const i of invoices) { const x = m(month(i.issuedAt!)); x.invoices += 1; x.invoicedMinor += i.totalMinor; }
  for (const p of payments) { const x = m(month(p.succeededAt)); x.paidMinor += p.amountMinor; x.refundedMinor += p.refundedMinor; }
  const byOrg = new Map<string, SubscriptionOrg>();
  for (const i of invoices) {
    const o = byOrg.get(i.organizationId) ?? byOrg.set(i.organizationId, { organizationId: i.organizationId, name: i.organization.name, invoices: 0, invoicedMinor: 0, paidMinor: 0, outstandingMinor: 0 }).get(i.organizationId)!;
    o.invoices += 1; o.invoicedMinor += i.totalMinor; o.paidMinor += i.amountPaidMinor; o.outstandingMinor += Math.max(0, i.totalMinor - i.amountPaidMinor);
  }
  const months = [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
  const organizations = [...byOrg.values()].sort((a, b) => a.name.localeCompare(b.name));
  const sum = (k: keyof Omit<SubscriptionMonth, "month">) => months.reduce((a, x) => a + x[k], 0);
  return { months, organizations, totals: { invoices: sum("invoices"), invoicedMinor: sum("invoicedMinor"), paidMinor: sum("paidMinor"), refundedMinor: sum("refundedMinor"), outstandingMinor: organizations.reduce((a, x) => a + x.outstandingMinor, 0) } };
}

export async function revenueData(r: Range, f: Filters) {
  const [subscriptions, hospitals] = await Promise.all([subscriptionRevenue(r), hospitalBillingData(r, f, f.organizationId ? "facilityId" : "organizationId")]);
  return { subscriptions, hospitals };
}

/** The Revenue CSV: the same builders as the screen. */
export async function revenueCsvRows(r: Range, f: Filters): Promise<string[][]> {
  const d = await revenueData(r, f);
  const cell = (v: unknown) => (v === null || v === undefined ? "" : String(v));
  const out: string[][] = [["section", "key", "measure", "value"]];
  for (const x of d.subscriptions.months) for (const k of ["invoices", "invoicedMinor", "paidMinor", "refundedMinor"] as const) out.push(["subscriptions by month", x.month, k, cell(x[k])]);
  for (const x of d.subscriptions.organizations) for (const k of ["invoices", "invoicedMinor", "paidMinor", "outstandingMinor"] as const) out.push(["subscriptions by organisation", x.name, k, cell(x[k])]);
  for (const x of [d.hospitals.all, ...d.hospitals.rows]) for (const k of ["billsRaised", "billedMinor", "paymentsCollected", "collectedMinor"] as const) out.push(["hospital billing", x.label, k, cell(x[k])]);
  return out;
}
