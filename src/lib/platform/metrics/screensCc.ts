import { prisma } from "@/lib/db";
import { SNAPSHOT, breakdown, series, total, type Filters, type Range } from "./query";
import { BANDS } from "./definitionsCc";
import { showCount, SUPPRESSED, type Shown } from "./suppress";

/**
 * Command centre §18.1–18.2: what the hospital-operations and patient-platform screens (and their tiles, exports and
 * reports) read. Rollup rows only, aggregated here and suppressed before anything leaves the server:
 *   - a count from 1 to 4 is "<5"; a sum (money, minutes) goes with its count;
 *   - a rate or an average is shown only when the count behind it is 5 or more (else "<5");
 *   - medians and 90th percentiles are the band they fall in, from the band breakdown.
 */
type Row = { metric: string; day: Date; dims: Record<string, string>; value: bigint; sum: bigint | null };
/** Security wave 2: hospital billing totals are revenue, shown only with the console REVENUE capability (revenue.ts). */
export const REVENUE_OPS_METRICS = ["ops.billing.raised", "ops.billing.collected"] as const;
export const OPS_METRICS = ["ops.opd.visits", "ops.opd.wait", "ops.ed.arrivals", "ops.ed.toTriage", "ops.ed.toDoctor", "ops.admissions", "ops.discharges", "ops.beds", "ops.ot", "ops.lab.tat", "ops.rad.tat", "ops.critical.ack", "ops.pharmacy.dispensed", "ops.medRound", "ops.preauth", "ops.noShow"] as const;

async function load(metrics: readonly string[], from: Date, to: Date, f: Filters): Promise<Row[]> {
  const rows = (await prisma.platformMetricDaily.findMany({ where: { metric: { in: [...metrics] }, day: { gte: from, lte: to } }, select: { metric: true, day: true, dims: true, value: true, sum: true } })) as unknown as Row[];
  const want = Object.entries(f).filter(([, v]) => v) as [string, string][];
  const kept = rows.filter((r) => want.every(([k, v]) => !(k in r.dims) || r.dims[k] === v));
  // Snapshots: only the last day in the range that has rows, per metric.
  const lastDay = new Map<string, number>();
  for (const r of kept) if (SNAPSHOT.has(r.metric)) lastDay.set(r.metric, Math.max(lastDay.get(r.metric) ?? 0, r.day.getTime()));
  return kept.filter((r) => !SNAPSHOT.has(r.metric) || r.day.getTime() === lastDay.get(r.metric));
}

const pct = (num: number, den: number): Shown | null => (den <= 0 ? null : den < 5 || (num > 0 && num < 5) ? SUPPRESSED : Math.round((num / den) * 1000) / 10);
const avg = (sum: number, count: number): Shown | null => (count <= 0 ? null : count < 5 ? SUPPRESSED : Math.round((sum / count) * 10) / 10);
const money = (sum: number, count: number): Shown => (count > 0 && count < 5 ? SUPPRESSED : sum);
function bandAt(bands: Record<string, number>, p: number): string | null {
  const totalN = BANDS.reduce((a, b) => a + (bands[b] ?? 0), 0);
  if (totalN < 5) return totalN ? SUPPRESSED : null;
  let cum = 0;
  for (const b of BANDS) { cum += bands[b] ?? 0; if (cum >= p * totalN) return b; }
  return null;
}

export interface OpsSummary {
  key: string; label: string;
  opdVisits: Shown; opdWaitAvg: Shown | null; opdWaitP50: string | null; opdWaitP90: string | null;
  edArrivals: Shown; edTriageAvg: Shown | null; edTriageP50: string | null; edDoctorAvg: Shown | null; edDoctorP50: string | null;
  admissions: Shown; discharges: Shown; losDays: Shown | null; bedOccupancy: Shown | null; beds: Shown;
  otUtilisation: Shown | null; otCases: Shown; labTatAvg: Shown | null; labTatP50: string | null; radTatAvg: Shown | null; radTatP50: string | null;
  criticalResults: Shown; criticalOpen: Shown; criticalAckP50: string | null; criticalAckAvg: Shown | null;
  dispensed: Shown; medRoundCompletion: Shown | null; dosesDue: Shown;
  preauthDecided: Shown; preauthApproved: Shown | null; preauthTatAvg: Shown | null; appointments: Shown; noShowRate: Shown | null;
}

function summarise(rows: Row[], key: string, label: string): OpsSummary {
  const acc = new Map<string, { v: number; s: number; bands: Record<string, number>; by: Record<string, number> }>();
  for (const r of rows) {
    const a = acc.get(r.metric) ?? { v: 0, s: 0, bands: {}, by: {} };
    const v = Number(r.value), s = Number(r.sum ?? 0);
    a.v += v; a.s += s;
    if (r.dims.band) a.bands[r.dims.band] = (a.bands[r.dims.band] ?? 0) + v;
    if (r.dims.status) a.by[r.dims.status] = (a.by[r.dims.status] ?? 0) + v;
    if (r.metric === "ops.ot" && r.dims.status) a.by[`${r.dims.status}:min`] = (a.by[`${r.dims.status}:min`] ?? 0) + s;
    acc.set(r.metric, a);
  }
  const g = (m: string) => acc.get(m) ?? { v: 0, s: 0, bands: {}, by: {} };
  const beds = g("ops.beds"), ot = g("ops.ot"), crit = g("ops.critical.ack"), med = g("ops.medRound"), pre = g("ops.preauth"), ns = g("ops.noShow");
  const critAck = crit.by.acknowledged ?? 0;
  const critBands = Object.fromEntries(Object.entries(crit.bands).filter(([b]) => b !== "open"));
  const otUsed = (ot.by["COMPLETED:min"] ?? 0) + (ot.by["IN_PROGRESS:min"] ?? 0), otAvail = ot.by["available:min"] ?? 0;
  const otCases = (ot.by.COMPLETED ?? 0) + (ot.by.IN_PROGRESS ?? 0) + (ot.by.PLANNED ?? 0) + (ot.by.SCHEDULED ?? 0);
  const dosesDue = med.v - (med.by.CANCELLED ?? 0);
  const appts = ns.v - (ns.by.CANCELLED ?? 0);
  return {
    key, label,
    opdVisits: showCount(g("ops.opd.visits").v), opdWaitAvg: avg(g("ops.opd.wait").s, g("ops.opd.wait").v), opdWaitP50: bandAt(g("ops.opd.wait").bands, 0.5), opdWaitP90: bandAt(g("ops.opd.wait").bands, 0.9),
    edArrivals: showCount(g("ops.ed.arrivals").v), edTriageAvg: avg(g("ops.ed.toTriage").s, g("ops.ed.toTriage").v), edTriageP50: bandAt(g("ops.ed.toTriage").bands, 0.5),
    edDoctorAvg: avg(g("ops.ed.toDoctor").s, g("ops.ed.toDoctor").v), edDoctorP50: bandAt(g("ops.ed.toDoctor").bands, 0.5),
    admissions: showCount(g("ops.admissions").v), discharges: showCount(g("ops.discharges").v),
    losDays: g("ops.discharges").v < 5 ? (g("ops.discharges").v ? SUPPRESSED : null) : Math.round((g("ops.discharges").s / g("ops.discharges").v / 24) * 10) / 10,
    // Occupied beds are inpatients: 1–4 occupied shows <5 (the bed count itself is capacity, not people).
    bedOccupancy: beds.v ? ((beds.by.OCCUPIED ?? 0) > 0 && (beds.by.OCCUPIED ?? 0) < 5 ? SUPPRESSED : Math.round(((beds.by.OCCUPIED ?? 0) / beds.v) * 1000) / 10) : null, beds: beds.v,
    otUtilisation: otAvail ? (otCases > 0 && otCases < 5 ? SUPPRESSED : Math.round((otUsed / otAvail) * 1000) / 10) : null, otCases: showCount(otCases),
    labTatAvg: avg(g("ops.lab.tat").s, g("ops.lab.tat").v), labTatP50: bandAt(g("ops.lab.tat").bands, 0.5),
    radTatAvg: avg(g("ops.rad.tat").s, g("ops.rad.tat").v), radTatP50: bandAt(g("ops.rad.tat").bands, 0.5),
    criticalResults: showCount(crit.v), criticalOpen: showCount(crit.by.open ?? 0), criticalAckP50: bandAt(critBands, 0.5), criticalAckAvg: avg(crit.s, critAck),
    dispensed: showCount(g("ops.pharmacy.dispensed").v), medRoundCompletion: pct(med.by.GIVEN ?? 0, dosesDue), dosesDue: showCount(dosesDue),
    preauthDecided: showCount(pre.v), preauthApproved: pct(pre.by.APPROVED ?? 0, pre.v), preauthTatAvg: avg(pre.s, pre.v),
    appointments: showCount(appts), noShowRate: pct(ns.by.NO_SHOW ?? 0, appts),
  };
}

/** Operations: one summary per organisation (or per facility of one organisation), plus the whole set. */
export async function opsData(r: Range, f: Filters, by: "organizationId" | "facilityId" = "organizationId") {
  const [cur, prev] = await Promise.all([load(OPS_METRICS, r.from, r.to, f), load(OPS_METRICS, r.prevFrom, r.prevTo, f)]);
  const keys = [...new Set(cur.map((x) => x.dims[by]).filter(Boolean))];
  const names = by === "organizationId"
    ? new Map((await prisma.organization.findMany({ where: { id: { in: keys } }, select: { id: true, name: true } })).map((o) => [o.id, o.name]))
    : new Map((await prisma.facility.findMany({ where: { id: { in: keys } }, select: { id: true, name: true } })).map((o) => [o.id, o.name]));
  return {
    all: summarise(cur, "all", "All"), prev: summarise(prev, "all", "Previous period"),
    rows: keys.map((k) => summarise(cur.filter((x) => x.dims[by] === k), k, names.get(k) ?? k)).sort((a, b) => a.label.localeCompare(b.label)),
  };
}

/** A daily series of one operations metric (counts), suppressed, for the charts. */
export const opsSeries = (metric: string, r: Range, f: Filters, where: Record<string, string> = {}) => series(metric, r, f, where);

/** §18.2 the patient platform. */
export async function patientPlatformData(r: Range, f: Filters) {
  const [source, language, links, sharesCreated, sharesByKind, sharesEnded, consents, consentCats, proxies, scan, dsr, uploads, confirmed, bookings, households, signups] = await Promise.all([
    breakdown("patients.signupSource", "source", r, f), breakdown("patients.signupSource", "language", r, f), breakdown("patients.links", "status", r, f),
    breakdown("shares.created", "category", r, f), breakdown("shares.created", "kind", r, f), breakdown("shares.ended", "status", r, f),
    breakdown("consents.decided", "status", r, f), breakdown("consents.decided", "category", r, f), breakdown("proxies.byStatus", "status", r, f),
    breakdown("scanShare.checkins", "status", r, f), breakdown("dsr.requests", "ageBand", r, f), total("records.uploaded", r, f), total("records.reviewed", r, f, { outcome: "CONFIRMED" }),
    total("activity", r, f, { kind: "bookings" }), breakdown("households.members", "memberType", r, f), series("patients.signupSource", r, f),
  ]);
  const linkTotal = links.cells.reduce((a, c) => a + (typeof c.value === "number" ? c.value : 0), 0);
  const active = links.cells.find((c) => c.key === "ACTIVE")?.value;
  return {
    source, language, links, linkSuccess: typeof active === "number" && linkTotal >= 5 ? Math.round((active / linkTotal) * 1000) / 10 : linkTotal ? SUPPRESSED : null,
    sharesCreated, sharesByKind, sharesEnded, consents, consentCats, proxies, scan, dsr, uploads, confirmed, bookings, households, signups,
    confirmationRate: uploads.raw >= 5 && confirmed.raw >= 5 ? Math.round((confirmed.raw / uploads.raw) * 1000) / 10 : uploads.raw ? SUPPRESSED : null,
  };
}

/** Security wave 2: hospital billing totals per organisation (or per facility of one), counts and sums only, "<5"
 *  suppressed. Read by the Revenue screen and its export, which need the console REVENUE capability. */
export interface HospitalBilling { key: string; label: string; billsRaised: Shown; billedMinor: Shown; paymentsCollected: Shown; collectedMinor: Shown }
export async function hospitalBillingData(r: Range, f: Filters, by: "organizationId" | "facilityId" = "organizationId") {
  const cur = await load(REVENUE_OPS_METRICS, r.from, r.to, f);
  const keys = [...new Set(cur.map((x) => x.dims[by]).filter(Boolean))];
  const names = by === "organizationId"
    ? new Map((await prisma.organization.findMany({ where: { id: { in: keys } }, select: { id: true, name: true } })).map((o) => [o.id, o.name]))
    : new Map((await prisma.facility.findMany({ where: { id: { in: keys } }, select: { id: true, name: true } })).map((o) => [o.id, o.name]));
  const one = (rows: Row[], key: string, label: string): HospitalBilling => {
    const t = (m: string) => rows.filter((x) => x.metric === m).reduce((a, x) => ({ v: a.v + Number(x.value), s: a.s + Number(x.sum ?? 0) }), { v: 0, s: 0 });
    const raised = t("ops.billing.raised"), paid = t("ops.billing.collected");
    return { key, label, billsRaised: showCount(raised.v), billedMinor: money(raised.s, raised.v), paymentsCollected: showCount(paid.v), collectedMinor: money(paid.s, paid.v) };
  };
  return { all: one(cur, "all", "All"), rows: keys.map((k) => one(cur.filter((x) => x.dims[by] === k), k, names.get(k) ?? k)).sort((a, b) => a.label.localeCompare(b.label)) };
}
