import { prisma } from "@/lib/db";
import { breakdown, cohortTable, type Filters, type Range } from "../metrics/query";
import { overviewData, aiData, growthData } from "../metrics/screens";
import { opsData, opsSeries } from "../metrics/screensCc";
import { costAgainstBudget, pipeline, unitEconomics } from "../business";
import { securityPosture } from "../securityPosture";
import { complianceCc } from "../complianceCc";
import { engineeringData } from "../engineering";
import { aiView } from "../views";
import type { Shown, ShownCell } from "../metrics/suppress";

/**
 * Command centre §19: the report templates. Each is a list of sections built from the SAME suppressed builders as the
 * screens (so "<5" holds in every report), stored as JSON with the report and rendered as HTML, PDF and CSV from that
 * one copy. Sections hold aggregates, platform metadata and company numbers only: never a patient or clinical text.
 */
export type Cell = string | number | null;
export type ReportSection =
  | { kind: "kpis"; title: string; items: { label: string; value: Cell; prev?: Cell; note?: string }[] }
  | { kind: "table"; title: string; columns: string[]; rows: Cell[][]; note?: string }
  | { kind: "chart"; title: string; points: { t: string; value: Cell }[]; unit?: "usd" | "min" | "pct" }
  | { kind: "text"; title: string; text: string };
export interface ReportData { title: string; subtitle: string; sections: ReportSection[] }

export const TEMPLATES = {
  WEEKLY_BUSINESS: { title: "Weekly business report", description: "Growth, hospitals, pipeline and cost", cadence: "WEEKLY" },
  MONTHLY_BOARD: { title: "Monthly board report", description: "KPIs, cohorts, unit economics, milestones and risks", cadence: "MONTHLY" },
  SECURITY: { title: "Security report", description: "Posture, incidents, sign-in anomalies and waivers", cadence: "WEEKLY" },
  COMPLIANCE: { title: "Compliance report", description: "Checklist, sign-offs, data-subject requests and retention", cadence: "MONTHLY" },
  AI_QUALITY: { title: "AI quality report", description: "Evaluations, abstention, cost and switches", cadence: "WEEKLY" },
  HOSPITAL_OPERATIONS: { title: "Hospital operations report", description: "One hospital's operations (choose the hospital)", cadence: "WEEKLY" },
  ENGINEERING: { title: "Engineering report", description: "CI, gates and deploys", cadence: "WEEKLY" },
} as const;
export type TemplateId = keyof typeof TEMPLATES;
export const isTemplate = (t: unknown): t is TemplateId => typeof t === "string" && t in TEMPLATES;

const c = (v: Shown | number | string | null | undefined): Cell => (v === undefined ? null : (v as Cell));
const cells = (b: { cells: ShownCell[]; total: Shown }, keyLabel = (k: string) => k): Cell[][] => [...b.cells.map((x) => [keyLabel(x.key), c(x.value)]), ["Total", c(b.total)]];
const money = (n: number) => `$${n.toFixed(2)}`;
const pts = (s: { t: string; value: Shown }[]) => s.map((p) => ({ t: p.t, value: c(p.value) }));
const orgNames = async () => new Map((await prisma.organization.findMany({ select: { id: true, name: true } })).map((o) => [o.id, o.name]));

async function weeklyBusiness(r: Range, f: Filters): Promise<ReportSection[]> {
  const [o, g, pipe, cost] = await Promise.all([overviewData(r, f), growthData(r, f), pipeline(), costAgainstBudget(r.to)]);
  const t = o.tiles;
  return [
    { kind: "kpis", title: "Growth", items: [
      { label: "Patient accounts", value: c(t.accounts.value), prev: c(t.accounts.prev) }, { label: "Weekly active patients", value: c(t.wau.value), prev: c(t.wau.prev) },
      { label: "Records uploaded", value: c(t.uploads.value), prev: c(t.uploads.prev) }, { label: "AI questions", value: c(t.aiQuestions.value), prev: c(t.aiQuestions.prev) },
      { label: "Active doctors", value: c(t.doctors.value), prev: c(t.doctors.prev) },
    ] },
    { kind: "chart", title: "Sign-ups per day", points: pts(g.signups) },
    { kind: "table", title: "Funnel", columns: ["Step", "People"], rows: cells(g.funnel) },
    { kind: "kpis", title: "Hospitals", items: [{ label: "Live", value: t.hospitalsLive }, { label: "Pilot", value: t.hospitalsPilot }, { label: "Onboarding", value: t.hospitalsOnboarding }, { label: "Organisations", value: t.organisations }] },
    { kind: "table", title: "Pipeline", columns: ["Stage", "Leads", "Value / month (INR)"], rows: pipe.byStage.map((s) => [s.stage, s.leads, Math.round(s.valueMinor / 100)]) },
    { kind: "table", title: "Stage conversion", columns: ["From", "To", "Reached", "Converted", "%"], rows: pipe.conversion.map((x) => [x.from, x.to, x.reached, x.converted, x.pct]) },
    { kind: "table", title: `Cost, ${cost.month}`, columns: ["Component", "Actual", "Budget", "Forecast"], rows: [...cost.lines.map((l) => [l.component, money(l.actual), money(l.budget), money(l.forecast)]), ["Total", money(cost.actual), money(cost.budget), money(cost.forecast)]] },
  ];
}

async function monthlyBoard(r: Range, f: Filters): Promise<ReportSection[]> {
  const [o, cohorts, units, comp, sec, open] = await Promise.all([overviewData(r, f), cohortTable(r), unitEconomics(r.to), complianceCc(), securityPosture(r),
    prisma.platformIncident.findMany({ where: { status: "OPEN" }, select: { title: true, severity: true, declaredAt: true } })]);
  const t = o.tiles;
  return [
    { kind: "kpis", title: "Key figures", items: [
      { label: "Hospitals live", value: t.hospitalsLive }, { label: "Patient accounts", value: c(t.accounts.value), prev: c(t.accounts.prev) }, { label: "Weekly active patients", value: c(t.wau.value), prev: c(t.wau.prev) },
      { label: "Active doctors", value: c(t.doctors.value), prev: c(t.doctors.prev) }, { label: "AI questions", value: c(t.aiQuestions.value), prev: c(t.aiQuestions.prev) }, { label: "Event error rate %", value: t.errorRate },
    ] },
    { kind: "table", title: "Weekly cohorts: retention", columns: ["Cohort week", "Size", "W1", "W2", "W4", "W8", "W12"], rows: cohorts.map((x) => [x.cohortWeek, c(x.size), ...[0, 1, 3, 7, 11].map((i) => (x.cells[i]?.count === null || x.cells[i] === undefined ? null : `${x.cells[i].pct} (${String(x.cells[i].count)})`))]) },
    { kind: "table", title: `Unit economics, ${units.month}`, columns: ["Hospital", "Activity share %", "Infrastructure", "AI", "Cost to serve"], rows: units.rows.map((u) => [u.name, u.activitySharePct, money(u.infraUsd), typeof u.aiUsd === "number" ? money(u.aiUsd) : u.aiUsd, typeof u.costToServeUsd === "number" ? money(u.costToServeUsd) : u.costToServeUsd]) },
    { kind: "table", title: "Milestones (launch trackers)", columns: ["Tracker", "Done %", "Items", "Blocking open", "Overdue"], rows: comp.trackers.map((x) => [x.label, x.pct, x.items, x.blockingOpen, x.overdue]) },
    { kind: "table", title: "Risks", columns: ["Risk", "Detail"], rows: [
      ...open.map((i) => [`${i.severity} incident open`, i.title]),
      ["Launch blockers open", t.launchBlockers], ["ASVS fails open", sec.asvs?.fail ?? null],
      ...sec.waivers.filter((w) => w.daysLeft <= 30).map((w) => [`npm audit waiver ${w.package}`, `review by ${w.reviewBy}`]),
    ] },
  ];
}

async function security(r: Range): Promise<ReportSection[]> {
  const [p, incidents] = await Promise.all([securityPosture(r), prisma.platformIncident.findMany({ where: { declaredAt: { gte: r.from, lte: new Date(r.to.getTime() + 86_400_000) } }, select: { title: true, severity: true, status: true, declaredAt: true } })]);
  return [
    { kind: "kpis", title: "Posture", items: [{ label: "ASVS pass", value: p.asvs?.pass ?? null }, { label: "ASVS fail", value: p.asvs?.fail ?? null }, { label: "Rate-limit refusals (7 days)", value: p.hits.byPrefix.reduce((a, h) => a + h.hits, 0) },
      { label: "Console members with a key", value: p.passkeys.reduce((a, x) => a + x.withKey, 0) }, { label: "Current MFA key", value: p.keys.current }] },
    { kind: "table", title: "Authenticator on, by role", columns: ["Role", "Accounts"], rows: cells(p.mfaOn) },
    { kind: "table", title: "Authenticator off, by role", columns: ["Role", "Accounts"], rows: cells(p.mfaOff) },
    { kind: "table", title: "Sign-in anomalies: failed sign-ins by surface", columns: ["Surface", "Failures"], rows: cells(p.failed) },
    { kind: "table", title: "Access requests and break-glass", columns: ["Kind", "Status", "Count"], rows: [...p.access.cells.map((x) => ["access request", x.key, c(x.value)]), ...p.breakGlass.cells.map((x) => ["break-glass", x.key, c(x.value)])] },
    { kind: "table", title: "Incidents declared in the range", columns: ["Severity", "Title", "Status", "Declared"], rows: incidents.map((i) => [i.severity, i.title, i.status, i.declaredAt.toISOString().slice(0, 10)]) },
    { kind: "table", title: "Waivers", columns: ["Package", "Severity", "Owner", "Review by", "Days left"], rows: p.waivers.map((w) => [w.package, w.severity, w.owner, w.reviewBy, w.daysLeft]) },
    { kind: "table", title: "ASVS fails", columns: ["ASVS", "Gap", "Owner", "By"], rows: (p.asvs?.fails ?? []).map((x) => [x.id, x.gap, x.owner, x.by]) },
  ];
}

async function compliance(r: Range): Promise<ReportSection[]> {
  const [cc, signOffs, consents] = await Promise.all([complianceCc(), prisma.clinicalSignOff.findMany({ orderBy: { signedOffAt: "desc" }, take: 10, select: { scope: true, signedOffAt: true, revokedAt: true } }), breakdown("consents.decided", "status", r)]);
  return [
    { kind: "table", title: "Launch trackers", columns: ["Tracker", "Done %", "Items", "Blocking open", "Overdue"], rows: cc.trackers.map((x) => [x.label, x.pct, x.items, x.blockingOpen, x.overdue]) },
    { kind: "table", title: "Clinical sign-offs", columns: ["Scope", "Signed off", "Revoked"], rows: signOffs.map((s) => [String(s.scope), s.signedOffAt.toISOString().slice(0, 10), s.revokedAt ? s.revokedAt.toISOString().slice(0, 10) : null]) },
    { kind: "table", title: "Data-subject requests by age", columns: ["Age", "Requests"], rows: cells(cc.dsr) },
    { kind: "table", title: "Consents decided in the range (counts)", columns: ["Status", "Decisions"], rows: cells(consents) },
    { kind: "table", title: "Retention jobs (30 days)", columns: ["Step", "Removed"], rows: Object.entries(cc.retention).map(([k, v]) => [k, Number(v)]) },
    { kind: "text", title: "Last restore drill", text: cc.restoreDrill ? `${cc.restoreDrill.at ? cc.restoreDrill.at.toISOString().slice(0, 10) : ""} (${cc.restoreDrill.source})` : "No restore drill recorded." },
  ];
}

async function aiQuality(r: Range, f: Filters): Promise<ReportSection[]> {
  const [d, a, langs, off] = await Promise.all([aiData(r, f), aiView(), prisma.aiLanguageSwitch.findMany({ select: { language: true, enabled: true } }), prisma.facilityAiSwitch.count({ where: { enabled: false } })]);
  return [
    { kind: "kpis", title: "Usage and cost", items: [{ label: "AI questions", value: c(d.cost.value), prev: c(d.cost.prev) }, { label: "Cost (USD)", value: typeof d.cost.sum === "number" ? money(d.cost.sum / 1_000_000) : c(d.cost.sum) }, { label: "Facilities with AI off", value: off }] },
    { kind: "chart", title: "AI questions per day", points: pts(d.requests) },
    { kind: "table", title: "Outcomes (abstention = no record)", columns: ["Outcome", "Questions"], rows: cells(d.byOutcome) },
    { kind: "table", title: "By mode", columns: ["Mode", "Questions"], rows: cells(d.byMode) },
    { kind: "table", title: "Evaluation history", columns: ["Phase", "Split", "Recall@8", "MRR", "Confidently wrong"], rows: a.evaluations.slice(-15).map((e) => [c(e.phase as number), String(e.split ?? ""), c(e.recall8 as number), c(e.mrr as number), c(e.confidentlyWrong as number)]) },
    { kind: "table", title: "Language switches", columns: ["Language", "On"], rows: langs.map((l) => [l.language, l.enabled ? "yes" : "no"]) },
  ];
}

async function operations(r: Range, f: Filters): Promise<ReportSection[]> {
  if (!f.organizationId) return [{ kind: "text", title: "Choose a hospital", text: "The hospital operations report needs a hospital (the organisation filter)." }];
  const names = await orgNames();
  const [d, opd] = await Promise.all([opsData(r, f, "facilityId"), opsSeries("ops.opd.visits", r, f)]);
  const a = d.all;
  return [
    { kind: "text", title: "Hospital", text: names.get(f.organizationId) ?? f.organizationId },
    { kind: "kpis", title: "Operations", items: [
      { label: "OPD visits", value: c(a.opdVisits), prev: c(d.prev.opdVisits) }, { label: "OPD wait (min)", value: c(a.opdWaitAvg), note: a.opdWaitP50 ? `median ${a.opdWaitP50}` : undefined },
      { label: "ED arrivals", value: c(a.edArrivals), prev: c(d.prev.edArrivals) }, { label: "ED time to triage (min)", value: c(a.edTriageAvg) }, { label: "ED time to doctor (min)", value: c(a.edDoctorAvg) },
      { label: "Admissions", value: c(a.admissions) }, { label: "Discharges", value: c(a.discharges) }, { label: "Length of stay (days)", value: c(a.losDays) },
      { label: "Bed occupancy %", value: c(a.bedOccupancy) }, { label: "OT utilisation %", value: c(a.otUtilisation) }, { label: "Lab turnaround (min)", value: c(a.labTatAvg) }, { label: "Radiology turnaround (min)", value: c(a.radTatAvg) },
      { label: "Critical results", value: c(a.criticalResults) }, { label: "Critical acknowledgement (min)", value: c(a.criticalAckAvg) }, { label: "Dispensing", value: c(a.dispensed) },
      { label: "Medication-round completion %", value: c(a.medRoundCompletion) }, { label: "Bills raised", value: c(a.billsRaised) }, { label: "Billed (INR)", value: typeof a.billsRaisedMinor === "number" ? Math.round(a.billsRaisedMinor / 100) : c(a.billsRaisedMinor) },
      { label: "Collected (INR)", value: typeof a.collectedMinor === "number" ? Math.round(a.collectedMinor / 100) : c(a.collectedMinor) }, { label: "Pre-auth approval %", value: c(a.preauthApproved) }, { label: "No-show rate %", value: c(a.noShowRate) },
    ] },
    { kind: "chart", title: "OPD visits per day", points: pts(opd) },
    { kind: "table", title: "By facility", columns: ["Facility", "OPD visits", "ED arrivals", "Admissions", "Bed occupancy %", "Lab TAT (min)", "No-show %"], rows: d.rows.map((x) => [x.label, c(x.opdVisits), c(x.edArrivals), c(x.admissions), c(x.bedOccupancy), c(x.labTatAvg), c(x.noShowRate)]) },
  ];
}

async function engineering(): Promise<ReportSection[]> {
  const d = await engineeringData(30);
  return [
    { kind: "kpis", title: "CI", items: [{ label: "Run pass rate %", value: d.passRate }, { label: "Flaky gates", value: d.flakyGates }, { label: "Gates tracked", value: d.gateCount }, { label: "Deploys", value: d.deploys.length }, { label: "Open PRs", value: d.github ? d.prs.length : "pending" }] },
    { kind: "table", title: "Gates with the lowest pass rate", columns: ["Gate", "Runs", "Pass rate %", "Failures", "Flaky"], rows: d.gateRows.slice(0, 20).map((g) => [g.gate, g.runs, g.passRate, g.failures, g.flaky ? "yes" : ""]) },
    { kind: "table", title: "Deploys", columns: ["When", "State", "Target", "Commit"], rows: d.deploys.slice(0, 20).map((x) => [x.createdAt.toISOString().slice(0, 16).replace("T", " "), x.state, x.target, x.commitSha?.slice(0, 7) ?? null]) },
  ];
}

export async function buildReport(template: TemplateId, r: Range, f: Filters): Promise<ReportData> {
  const sections = template === "WEEKLY_BUSINESS" ? await weeklyBusiness(r, f) : template === "MONTHLY_BOARD" ? await monthlyBoard(r, f) : template === "SECURITY" ? await security(r)
    : template === "COMPLIANCE" ? await compliance(r) : template === "AI_QUALITY" ? await aiQuality(r, f) : template === "HOSPITAL_OPERATIONS" ? await operations(r, f) : await engineering();
  return { title: TEMPLATES[template].title, subtitle: `${r.label}${f.organizationId ? ` · hospital filter` : ""}`, sections };
}

