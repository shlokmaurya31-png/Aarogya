import { prisma } from "@/lib/db";
import { breakdown, breakdownKeyed, cohortTable, freshness, series, snapshotRows, total, type Filters, type Range } from "./query";
import { suppressBreakdown } from "./suppress";
import type { Shown } from "./suppress";

/**
 * Console 2 (§14): each metrics screen's data, built once and used by both its page and its CSV export, so an export
 * is exactly what's on screen (aggregates, suppressed). Reads the rollups only.
 */
export async function overviewData(r: Range, f: Filters) {
  const stage = await breakdown("hospitals.byStage", "stage", r);
  const stageOf = (s: string) => stage.cells.find((c) => c.key === s)?.value ?? 0;
  const [doctors, accounts, wau, uploads, ai, events, deadEvents, incidents, blockers, asOf] = await Promise.all([
    total("doctors.verified", r, f), total("patients.accounts", r, f), total("patients.active", r, f, { kind: "WAU" }),
    total("records.uploaded", r, f), total("ai.requests", r, f), total("events", r), total("events", r, {}, { status: "DEAD_LETTER" }),
    prisma.platformIncident.count({ where: { status: { not: "RESOLVED" } } }).catch(() => 0),
    prisma.launchItem.count({ where: { blocking: true, status: { notIn: ["DONE", "WAIVED"] } } }),
    freshness(),
  ]);
  const errorRate = events.raw ? Math.round((deadEvents.raw / events.raw) * 10_000) / 100 : 0;
  return {
    asOf,
    tiles: {
      organisations: (await breakdown("orgs.byStatus", "status", r)).cells.reduce((a, c) => a + (typeof c.value === "number" ? c.value : 0), 0),
      hospitalsLive: stageOf("LIVE"), hospitalsPilot: stageOf("PILOT_AGREED"), hospitalsOnboarding: stageOf("ONBOARDING"),
      doctors, accounts, wau, uploads, aiQuestions: ai, aiCostMicroUsd: ai.sum,
      errorRate, openIncidents: incidents, launchBlockers: blockers,
    },
    trends: { accounts: await series("patients.signups", r, f), uploads: await series("records.uploaded", r, f), ai: await series("ai.requests", r, f) },
  };
}

export async function growthData(r: Range, f: Filters) {
  const funnel = await breakdown("funnel", "step", r, f);
  const order = ["signup", "verified", "upload", "confirmed", "shared", "household"];
  return {
    funnel: { cells: order.map((k) => funnel.cells.find((c) => c.key === k) ?? { key: k, value: 0 as Shown, suppressed: false }), total: funnel.total },
    signups: await series("patients.signups", r, f),
    dau: await total("patients.active", r, f, { kind: "DAU" }), wau: await total("patients.active", r, f, { kind: "WAU" }), mau: await total("patients.active", r, f, { kind: "MAU" }),
    language: await breakdown("app.language", "language", r, f),
    byState: await breakdown("patients.accounts", "state", r, f),
    ageBand: await breakdown("patients.accounts", "ageBand", r, f),
    households: await breakdown("households.members", "memberType", r, f),
    device: await breakdown("app.device", "device", r, f), os: await breakdown("app.device", "os", r, f),
    cohorts: await cohortTable(r),
    staffWeekly: await staffWeeklyByHospital(r, f),
  };
}

export async function doctorsData(r: Range, f: Filters) {
  return {
    queue: await breakdown("doctors.queue", "ageBand", r),
    bySpecialty: await breakdown("doctors.verified", "specialty", r, f),
    byState: await breakdown("doctors.verified", "state", r, f),
    byLanguage: await breakdown("doctors.byLanguage", "language", r, f),
    completeness: await breakdown("doctors.complete", "status", r),
    bookings: await series("activity", r, f, { kind: "bookings" }), noShows: await total("activity", r, f, { kind: "noShows" }), bookingsTotal: await total("activity", r, f, { kind: "bookings" }),
    noResultBySpecialty: await breakdown("directory.noResult", "specialty", r, f), noResultByCity: await breakdown("directory.noResult", "city", r, f),
    topGaps: await breakdownKeyed("directory.noResult", (d) => `${d.specialty ?? "any"} · ${d.language ?? "any"}`, r, f),
  };
}

export async function recordsData(r: Range, f: Filters) {
  const proc = await total("records.processingMs", r);
  const reviewed = await breakdown("records.reviewed", "outcome", r);
  return {
    uploads: await series("records.uploaded", r, f), byType: await breakdown("records.uploaded", "documentType", r, f),
    ocr: await breakdown("records.steps", "outcome", r, f, { step: "OCR" }), translate: await breakdown("records.steps", "outcome", r, f, { step: "TRANSLATE" }),
    extract: await breakdown("records.steps", "outcome", r, f, { step: "EXTRACT" }), byLanguage: await breakdown("records.steps", "language", r, f),
    avgProcessingSeconds: proc.raw >= 5 && typeof proc.sum === "number" ? Math.round(proc.sum / proc.raw / 100) / 10 : null,
    reviewed, failures: await breakdown("records.failures", "reason", r),
  };
}

export async function aiData(r: Range, f: Filters) {
  return {
    requests: await series("ai.requests", r, f), cost: await total("ai.requests", r, f),
    byMode: await breakdown("ai.requests", "mode", r, f), byModel: await breakdown("ai.requests", "model", r, f),
    byOutcome: await breakdown("ai.requests", "outcome", r, f), byOrganization: await breakdown("ai.requests", "organizationId", r, f),
  };
}

export async function hospitalMetrics(organizationId: string, r: Range) {
  const f: Filters = { organizationId };
  const kinds = ["admissions", "opdVisits", "checkIns", "orders", "bills", "bookings"];
  const activity: Record<string, Awaited<ReturnType<typeof total>>> = {};
  for (const k of kinds) activity[k] = await total("activity", r, f, { kind: k });
  return { activity, activitySeries: await series("activity", r, f, { kind: "opdVisits" }), ai: await total("ai.requests", r, f), aiByMode: await breakdown("ai.requests", "mode", r, f), aiByFacility: await breakdown("ai.requests", "facilityId", r, f) };
}

export const EXPORTABLE = ["overview", "growth", "doctors", "records", "ai"] as const;
export type ExportView = (typeof EXPORTABLE)[number];

/** CSV rows for a view: every breakdown and series flattened (already suppressed). */
export async function exportRows(view: ExportView, r: Range, f: Filters): Promise<string[][]> {
  const data = view === "overview" ? await overviewData(r, f) : view === "growth" ? await growthData(r, f) : view === "doctors" ? await doctorsData(r, f) : view === "records" ? await recordsData(r, f) : await aiData(r, f);
  const out: string[][] = [["section", "key", "value", "sum"]];
  const walk = (prefix: string, v: unknown) => {
    if (v === null || v === undefined) return;
    if (Array.isArray(v)) { for (const p of v as { t?: string; key?: string; value: unknown; sum?: unknown }[]) out.push([prefix, String(p.t ?? p.key ?? ""), String(p.value), p.sum === undefined ? "" : String(p.sum)]); return; }
    if (v instanceof Date) { out.push([prefix, "", v.toISOString(), ""]); return; }
    if (typeof v === "object") {
      const o = v as Record<string, unknown>;
      if ("cells" in o && Array.isArray(o.cells)) { walk(prefix, o.cells); out.push([prefix, "total", String(o.total), ""]); return; }
      if ("value" in o && ("prev" in o || "raw" in o)) { out.push([prefix, "", String(o.value), o.sum === undefined ? "" : String(o.sum)]); return; }
      for (const [k, x] of Object.entries(o)) walk(prefix ? `${prefix}.${k}` : k, x);
      return;
    }
    out.push([prefix, "", String(v), ""]);
  };
  // Console 3: the cohort table flattens to one row per cohort and week (already suppressed).
  if ("cohorts" in data) {
    const d = data as { cohorts: { cohortWeek: string; size: unknown; cells: { count: unknown; pct: string | null }[] }[] };
    for (const c of d.cohorts) { out.push(["cohorts", `${c.cohortWeek} size`, String(c.size), ""]); c.cells.forEach((x, i) => { if (x.count !== null) out.push(["cohorts", `${c.cohortWeek} W${i + 1}`, String(x.count), x.pct ?? ""]); }); }
    walk("", { ...data, cohorts: undefined });
  } else walk("", data);
  return out;
}

export function toCsv(rows: string[][]): string {
  return rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\n") + "\n";
}

/** Console 3: hospital staff active in the last full week, per organisation (suppressed), with the week shown. */
export async function staffWeeklyByHospital(r: Range, f: Filters = {}) {
  const rows = await snapshotRows("staff.weeklyActive", r, f);
  const weeks = [...new Set(rows.map((x) => x.dims.week))].sort();
  const week = weeks.length > 1 ? weeks[weeks.length - 2] : weeks[0]; // the last FULL week
  const per = new Map<string, number>();
  for (const x of rows.filter((y) => y.dims.week === week)) per.set(x.dims.organizationId, (per.get(x.dims.organizationId) ?? 0) + x.value);
  const data = suppressBreakdown([...per].map(([key, value]) => ({ key, value })));
  return { week: week ?? null, data };
}

/** Console 3: one hospital's staff active per week (its own series; a week under 5 shows <5). */
export async function hospitalStaffWeekly(organizationId: string, r: Range, f: Filters = {}) {
  const rows = await snapshotRows("staff.weeklyActive", r, { ...f, organizationId });
  const per = new Map<string, number>();
  for (const x of rows) per.set(x.dims.week, (per.get(x.dims.week) ?? 0) + x.value);
  return [...per].sort((a, b) => a[0].localeCompare(b[0])).map(([t, v]) => ({ t, value: (v > 0 && v < 5 ? "<5" : v) as number | "<5" }));
}
