import { prisma } from "@/lib/db";
import { AI_LANGUAGES } from "@/lib/ai/languages";
import { FILTER_KEYS } from "./query";

/**
 * Console 3 (§12): the filter dropdowns, per screen, for the dimensions its metrics have. Options come from platform
 * data (organisations, facilities and their cities and states, staff roles, languages), never from patient data.
 * Filters live in the URL, so a saved view keeps them.
 */
type Key = (typeof FILTER_KEYS)[number];
export const SCREEN_FILTERS: Record<string, Key[]> = {
  overview: ["organizationId", "facilityId", "state", "language"],
  growth: ["organizationId", "facilityId", "state", "language", "role"],
  network: ["state", "city", "language"],
  records: ["language"],
  ai: ["organizationId", "facilityId"],
  hospital: ["role"],
  // Command centre §18
  operations: ["organizationId", "facilityId"],
  operationsHospital: ["facilityId"],
  patientPlatform: ["organizationId", "facilityId", "language"],
};
const ROLES = ["HOSPITAL_ADMIN", "MEDICAL_SUPERINTENDENT", "QUALITY_LEAD", "DOCTOR", "NURSE", "PHARMACIST", "LAB_TECHNICIAN", "RADIOLOGY_TECHNICIAN", "FRONT_DESK", "BILLING_OFFICER"];

export async function filterOptions(screen: keyof typeof SCREEN_FILTERS, within: { organizationId?: string } = {}) {
  const keys = SCREEN_FILTERS[screen];
  const [orgs, facilities] = await Promise.all([
    keys.includes("organizationId") ? prisma.organization.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true }, take: 500 }) : [],
    keys.some((k) => k === "facilityId" || k === "state" || k === "city") ? prisma.facility.findMany({ where: within.organizationId ? { organizationId: within.organizationId } : {}, orderBy: { name: "asc" }, select: { id: true, name: true, city: true, stateName: true }, take: 2000 }) : [],
  ]);
  const opts: Partial<Record<Key, { value: string; label: string }[]>> = {};
  for (const k of keys) {
    if (k === "organizationId") opts[k] = orgs.map((o) => ({ value: o.id, label: o.name }));
    if (k === "facilityId") opts[k] = facilities.map((f) => ({ value: f.id, label: f.name }));
    if (k === "state") opts[k] = [...new Set(facilities.map((f) => f.stateName).filter((x): x is string => !!x)), "unknown"].sort().map((v) => ({ value: v, label: v }));
    if (k === "city") opts[k] = [...new Set(facilities.map((f) => f.city).filter((x): x is string => !!x))].sort().map((v) => ({ value: v, label: v }));
    if (k === "language") opts[k] = AI_LANGUAGES.map((l) => ({ value: l, label: l }));
    if (k === "role") opts[k] = ROLES.map((r) => ({ value: r, label: r.toLowerCase().replace(/_/g, " ") }));
  }
  return opts;
}
