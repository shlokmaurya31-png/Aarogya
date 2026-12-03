/**
 * Command centre §17.4: every tile and chart that can be pinned to the home dashboard, from every area. Metadata only
 * (the renderers are in components/console/tiles.tsx); `source` names the one loader a tile's data comes from, so
 * the home page loads each source once, and only for the tiles pinned. Every source is suppressed server-side (§11).
 */
export type TileSize = "S" | "M" | "L";
export interface TileMeta { id: string; area: string; title: string; size: TileSize; source: string; href: string }

export const TILES: TileMeta[] = [
  // Overview (Console 2's KPI tiles and trends)
  { id: "kpi.organisations", area: "Hospitals", title: "Organisations", size: "S", source: "overview", href: "/console/hospitals" },
  { id: "kpi.hospitalsLive", area: "Hospitals", title: "Hospitals live", size: "S", source: "overview", href: "/console/pipeline" },
  { id: "kpi.hospitalsPilot", area: "Hospitals", title: "Hospitals in pilot", size: "S", source: "overview", href: "/console/pipeline" },
  { id: "kpi.hospitalsOnboarding", area: "Hospitals", title: "Hospitals onboarding", size: "S", source: "overview", href: "/console/pipeline" },
  { id: "kpi.doctors", area: "Doctors", title: "Active doctors", size: "S", source: "overview", href: "/console/network" },
  { id: "kpi.accounts", area: "Patients", title: "Patient accounts", size: "S", source: "overview", href: "/console/growth" },
  { id: "kpi.wau", area: "Patients", title: "Weekly active patients", size: "S", source: "overview", href: "/console/growth" },
  { id: "kpi.uploads", area: "Patients", title: "Records uploaded", size: "S", source: "overview", href: "/console/records" },
  { id: "kpi.aiQuestions", area: "AI", title: "AI questions", size: "S", source: "overview", href: "/console/ai" },
  { id: "kpi.aiCost", area: "AI", title: "AI cost", size: "S", source: "overview", href: "/console/ai" },
  { id: "kpi.errorRate", area: "Platform internals", title: "Event error rate", size: "S", source: "overview", href: "/console/spine" },
  { id: "kpi.incidents", area: "Operations", title: "Open incidents", size: "S", source: "overview", href: "/console/incidents" },
  { id: "kpi.launchBlockers", area: "Compliance", title: "Launch blockers", size: "S", source: "overview", href: "/console/launch" },
  { id: "chart.signups", area: "Patients", title: "Sign-ups per day", size: "M", source: "overview", href: "/console/growth" },
  { id: "chart.uploads", area: "Patients", title: "Records uploaded per day", size: "M", source: "overview", href: "/console/records" },
  { id: "chart.ai", area: "AI", title: "AI questions per day", size: "M", source: "overview", href: "/console/ai" },
  { id: "list.alerts", area: "Overview", title: "Alerts", size: "L", source: "notices", href: "/console/notifications" },
  { id: "list.approvals", area: "Overview", title: "Waiting for approval", size: "M", source: "pending", href: "/console/approvals" },
  // Command centre §18.1: hospital operations (all hospitals; each opens the operations screen, then a hospital)
  { id: "ops.opdVisits", area: "Operations", title: "OPD visits", size: "S", source: "ops", href: "/console/operations" },
  { id: "ops.opdWaitAvg", area: "Operations", title: "OPD wait", size: "S", source: "ops", href: "/console/operations" },
  { id: "ops.edTriageAvg", area: "Operations", title: "ED time to triage", size: "S", source: "ops", href: "/console/operations" },
  { id: "ops.bedOccupancy", area: "Operations", title: "Bed occupancy", size: "S", source: "ops", href: "/console/operations" },
  { id: "ops.otUtilisation", area: "Operations", title: "OT utilisation", size: "S", source: "ops", href: "/console/operations" },
  { id: "ops.labTatAvg", area: "Operations", title: "Lab turnaround", size: "S", source: "ops", href: "/console/operations" },
  { id: "ops.criticalAckAvg", area: "Operations", title: "Critical result acknowledgement", size: "S", source: "ops", href: "/console/operations" },
  { id: "ops.medRoundCompletion", area: "Operations", title: "Medication-round completion", size: "S", source: "ops", href: "/console/operations" },
  { id: "ops.noShowRate", area: "Operations", title: "No-show rate", size: "S", source: "ops", href: "/console/operations" },
  { id: "ops.billsRaisedMinor", area: "Operations", title: "Billed", size: "S", source: "ops", href: "/console/operations" },
  { id: "ops.byHospital", area: "Operations", title: "Operations by hospital", size: "L", source: "ops", href: "/console/operations" },
  // §18.2: the patient platform
  { id: "pp.linkSuccess", area: "Patients", title: "Linking success", size: "S", source: "pp", href: "/console/patient-platform" },
  // §18.3–18.9: the internals, security, engineering, business and compliance areas
  { id: "spine.dead", area: "Platform internals", title: "Dead letters", size: "S", source: "spine", href: "/console/spine?status=DEAD_LETTER" },
  { id: "spine.liveLag", area: "Platform internals", title: "Live lane: oldest waiting", size: "S", source: "spine", href: "/console/spine" },
  { id: "spine.chart", area: "Platform internals", title: "Events per day", size: "M", source: "spine", href: "/console/spine" },
  { id: "sys.connections", area: "Platform internals", title: "Database connections", size: "S", source: "sys", href: "/console/internals" },
  { id: "sys.errors", area: "Platform internals", title: "Error groups (30 days)", size: "S", source: "sys", href: "/console/internals" },
  { id: "sec.asvs", area: "Security", title: "ASVS fails open", size: "S", source: "sec", href: "/console/security" },
  { id: "sec.rateLimits", area: "Security", title: "Rate-limit refusals (7 days)", size: "S", source: "sec", href: "/console/security" },
  { id: "sec.passkeys", area: "Security", title: "Console members with a key", size: "S", source: "sec", href: "/console/settings/keys" },
  { id: "eng.passRate", area: "Engineering", title: "CI pass rate", size: "S", source: "eng", href: "/console/engineering" },
  { id: "eng.flaky", area: "Engineering", title: "Flaky gates", size: "S", source: "eng", href: "/console/engineering" },
  { id: "biz.cost", area: "Business", title: "Cost this month", size: "S", source: "biz", href: "/console/business" },
  { id: "biz.forecast", area: "Business", title: "Cost forecast", size: "S", source: "biz", href: "/console/business" },
  { id: "comp.blocking", area: "Compliance", title: "Blocking launch items open", size: "S", source: "comp", href: "/console/compliance" },
  { id: "pp.dsr", area: "Compliance", title: "Data-subject requests open", size: "S", source: "pp", href: "/console/patient-platform" },
];

export const TILE_IDS: ReadonlySet<string> = new Set(TILES.map((t) => t.id));
export const tileMeta = (id: string) => TILES.find((t) => t.id === id);

/** The default home (the Console 2 overview, rearranged). */
export const DEFAULT_LAYOUT: { id: string; size: TileSize }[] = [
  "list.alerts", "kpi.hospitalsLive", "kpi.hospitalsPilot", "kpi.doctors", "kpi.accounts", "kpi.wau", "kpi.aiQuestions",
  "kpi.uploads", "kpi.aiCost", "kpi.errorRate", "kpi.incidents", "kpi.launchBlockers", "kpi.organisations",
  "chart.signups", "chart.uploads", "chart.ai", "list.approvals",
].map((id) => ({ id, size: tileMeta(id)!.size }));
