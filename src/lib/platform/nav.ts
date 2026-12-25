import type { PlatformRole } from "@prisma/client";
import { may, type ConsoleCapability } from "./capabilities";
/**
 * Command centre §17.4: every console screen, grouped by area. The sidebar, the breadcrumbs, the command palette and
 * global search all read this one list, so a screen added here is reachable everywhere (and the canary crawl and the
 * phone-width journey iterate it).
 */
export interface NavScreen { href: string; label: string; keywords?: string; key?: string; /** a capability beyond VIEW (security wave 2) */ cap?: ConsoleCapability }
export interface NavArea { area: string; screens: NavScreen[] }

export const NAV: NavArea[] = [
  { area: "Overview", screens: [
    { href: "/console", label: "Home dashboard", keywords: "overview kpi tiles", key: "o" },
    { href: "/console/notifications", label: "Notifications", keywords: "alerts bell pending" },
    { href: "/console/approvals", label: "Approvals", keywords: "dangerous pending two-person cancel" },
  ] },
  { area: "Hospitals", screens: [
    { href: "/console/hospitals", label: "Hospitals and facilities", keywords: "organisations onboard", key: "h" },
    { href: "/console/pipeline", label: "Pipeline", keywords: "crm leads sales", key: "p" },
    { href: "/console/integrations", label: "Integrations", keywords: "abdm nhcx razorpay" },
    { href: "/console/flags", label: "Releases and flags", keywords: "feature rollout", key: "f" },
    { href: "/console/comms", label: "Communications", keywords: "announcements", key: "c" },
  ] },
  { area: "Patients", screens: [
    { href: "/console/growth", label: "Growth and patients", keywords: "funnel cohorts retention dau", key: "g" },
    { href: "/console/patient-platform", label: "Patient platform", keywords: "signups linking shares consents scan check-in closures dsr" },
    { href: "/console/patients", label: "Patient accounts (support)", keywords: "lookup lock" },
  ] },
  { area: "Doctors", screens: [
    { href: "/console/network", label: "Doctors and network", keywords: "directory specialty", key: "d" },
    { href: "/console/doctors", label: "Doctor verification", keywords: "queue" },
  ] },
  { area: "Operations", screens: [
    { href: "/console/operations", label: "Hospital operations", keywords: "opd ed admissions beds ot lab radiology pharmacy billing preauth no-show" },
    { href: "/console/records", label: "Records pipeline", keywords: "uploads ocr", key: "r" },
    { href: "/console/support", label: "Support", keywords: "tickets", key: "s" },
    { href: "/console/pilot", label: "Clinic pilot", keywords: "demo feedback metrics clinics adoption" },
    { href: "/console/incidents", label: "Incidents", keywords: "sev outage" },
  ] },
  { area: "AI", screens: [
    { href: "/console/ai", label: "AI and quality", keywords: "cost budgets providers evaluation abstention", key: "a" },
  ] },
  { area: "Platform internals", screens: [
    { href: "/console/health", label: "System health", keywords: "outbox lag" },
    { href: "/console/spine", label: "Event explorer", keywords: "events dead letter dlq consumers outbox lanes cron worker" },
    { href: "/console/internals", label: "System internals", keywords: "database tables indexes slow queries connections migrations configuration routes errors storage jobs" },
    { href: "/console/infra", label: "Infrastructure and cost", keywords: "vercel deploys", key: "i" },
    { href: "/console/engineering", label: "Engineering", keywords: "ci gates flaky tests prs deploys" },
  ] },
  { area: "Security", screens: [
    { href: "/console/security", label: "Security posture", keywords: "sign-ins lockouts sessions asvs zap waivers keys" },
    { href: "/console/people", label: "Staff and platform users", keywords: "members admins" },
    { href: "/console/team", label: "Team", keywords: "staff", key: "t" },
  ] },
  { area: "Compliance", screens: [
    { href: "/console/compliance", label: "Compliance", keywords: "dsr retention restore drill sign-off" },
    { href: "/console/launch", label: "Launch readiness", keywords: "checklist legal", key: "l" },
  ] },
  { area: "Business", screens: [
    { href: "/console/business", label: "Business and finance", keywords: "unit economics cost budget forecast pipeline value conversion" },
    { href: "/console/revenue", label: "Revenue", keywords: "subscriptions invoices payments billing totals", cap: "REVENUE" },
  ] },
  { area: "Reports", screens: [
    { href: "/console/reports", label: "Reports", keywords: "weekly monthly board archive schedule compare" },
  ] },
  { area: "Settings", screens: [
    { href: "/console/switches", label: "Switches and settings", keywords: "real data phi kill switch maintenance" },
    { href: "/console/settings/keys", label: "Security keys", keywords: "passkey webauthn" },
  ] },
];

/** The navigation a role sees: screens needing a capability it lacks are left out (the server refuses them too). */
export function navFor(role: PlatformRole): NavArea[] {
  return NAV.map((a) => ({ ...a, screens: a.screens.filter((s) => !s.cap || may(role, s.cap)) })).filter((a) => a.screens.length);
}

export const ALL_SCREENS: (NavScreen & { area: string })[] = NAV.flatMap((a) => a.screens.map((s) => ({ ...s, area: a.area })));

/** The screen a path belongs to (the longest matching prefix), and its area. */
export function screenOf(pathname: string): (NavScreen & { area: string }) | null {
  let best: (NavScreen & { area: string }) | null = null;
  for (const s of ALL_SCREENS) if ((pathname === s.href || pathname.startsWith(`${s.href}/`)) && (!best || s.href.length > best.href.length)) best = s;
  return best;
}

/** Breadcrumbs: Console › area › screen › (a detail page's own label). */
export function crumbsOf(pathname: string, detail?: string): { label: string; href?: string }[] {
  const s = screenOf(pathname);
  if (!s || s.href === "/console") return [{ label: "Home", href: "/console" }];
  const out: { label: string; href?: string }[] = [{ label: "Home", href: "/console" }, { label: s.area }, { label: s.label, href: s.href }];
  if (pathname !== s.href) out.push({ label: detail ?? "Detail" });
  return out;
}

/** Shortcuts: g then a letter. */
export const GO_KEYS: Record<string, string> = Object.fromEntries(ALL_SCREENS.filter((s) => s.key).map((s) => [s.key!, s.href]));
