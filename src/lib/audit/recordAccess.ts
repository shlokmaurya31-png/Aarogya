import type { RecordAccessPurpose, RecordAccessSurface } from "@prisma/client";
import { prisma } from "@/lib/db";
import { recordAuditEvent } from "@/lib/auth/audit";
import { rateLimit } from "@/lib/auth/rateLimit";
import { logRecordAccess, type AccessSurface } from "@/lib/sharing/accessLog";
import { logError } from "@/lib/safeLog";

/**
 * Security wave 1: every staff read of a patient's record is written down, in the same request, as an append-only
 * RecordAccessLog row (who, role, facility, patient, surface, purpose, when; never clinical content), and shown to the
 * person in their own access log ("who looked at my record", and the daily summary in their language). Reads by the
 * person themselves (a staff member opening their own chart) are SELF_ACCESS and not echoed to them.
 *
 * Alerts (audited as security.accessAlert, for the hospital admin and the platform team):
 *   VOLUME        one staff member reads more than 50 different patients within an hour
 *   OWN_HOUSEHOLD a staff member reads the record of someone in their own household
 *   AFTER_HOURS   20 or more different patients read between 22:00 and 06:00 India time, within an hour
 * Each fires at most once per staff member per hour (per patient per day for OWN_HOUSEHOLD).
 */
export const VOLUME_PATIENTS_PER_HOUR = 50;
export const AFTER_HOURS_PATIENTS = 20;
const HOUR = 3_600_000;
const SURFACE_FOR_PERSON: Record<RecordAccessSurface, AccessSurface> = { CHART: "CONSULT_VIEW", TIMELINE: "CONSULT_VIEW", SUMMARY: "CONSULT_VIEW", DOCUMENT: "DOCUMENT_DOWNLOAD", AI_ANSWER: "AI_ASK" };

export interface StaffRead {
  actorUserId: string;
  actorRole: string;
  facilityId: string;
  patientId: string;
  surface: RecordAccessSurface;
  purpose?: RecordAccessPurpose;
  breakGlassId?: string | null;
}

export async function recordStaffAccess(read: StaffRead, now = new Date()): Promise<void> {
  const purpose = read.purpose ?? "CARE";
  await prisma.recordAccessLog.create({ data: { actorUserId: read.actorUserId, actorRole: read.actorRole, facilityId: read.facilityId, patientId: read.patientId, surface: read.surface, purpose, breakGlassId: read.breakGlassId ?? null, at: now } });
  if (purpose !== "SELF_ACCESS") {
    const links = await prisma.personPatientLink.findMany({ where: { patientId: read.patientId, status: "ACTIVE" }, select: { personId: true } });
    for (const personId of new Set(links.map((l) => l.personId))) {
      await logRecordAccess({ personId, actorUserId: read.actorUserId, facilityId: read.facilityId, via: purpose === "PLATFORM_BREAK_GLASS" ? "BREAK_GLASS" : "TREATING", surface: SURFACE_FOR_PERSON[read.surface] });
    }
  }
  await checkAccessAlerts(read, now).catch((e) => logError("recordAccess.alerts", e));
}

/** India time hour (0-23). */
const istHour = (d: Date) => new Date(d.getTime() + 5.5 * HOUR).getUTCHours();

/** Volume and after-hours alerts are about the staff member's pattern, not one patient: no patient is named in them. */
async function alertOnce(key: string, windowMs: number, kind: string, read: StaffRead, detail: Record<string, unknown>, now: Date, namePatient = false) {
  if (!(await rateLimit(`access-alert:${key}`, 1, windowMs, now.getTime())).allowed) return;
  await recordAuditEvent("security.accessAlert", read.actorUserId, { kind, ...detail }, namePatient ? { facilityId: read.facilityId, patientId: read.patientId } : { facilityId: read.facilityId });
}

export async function checkAccessAlerts(read: StaffRead, now = new Date()): Promise<void> {
  if (read.purpose === "SELF_ACCESS") return;
  const since = new Date(now.getTime() - HOUR);
  const distinct = (await prisma.recordAccessLog.groupBy({ by: ["patientId"], where: { actorUserId: read.actorUserId, at: { gte: since, lte: now } } })).length;
  if (distinct > VOLUME_PATIENTS_PER_HOUR) await alertOnce(`volume:${read.actorUserId}`, HOUR, "VOLUME", read, { patients: distinct }, now);
  const h = istHour(now);
  if ((h >= 22 || h < 6) && distinct >= AFTER_HOURS_PATIENTS) await alertOnce(`after-hours:${read.actorUserId}`, HOUR, "AFTER_HOURS", read, { patients: distinct }, now);
  // Their own household: the staff member's own person and the patient's linked person share a household.
  const own = await prisma.personAccount.findFirst({ where: { userId: read.actorUserId, role: "OWNER", endedAt: null }, select: { personId: true } });
  if (!own) return;
  const patientPeople = (await prisma.personPatientLink.findMany({ where: { patientId: read.patientId, status: "ACTIVE" }, select: { personId: true } })).map((l) => l.personId);
  if (!patientPeople.length || patientPeople.includes(own.personId)) return;
  const mine = (await prisma.householdMember.findMany({ where: { personId: own.personId, status: "ACTIVE" }, select: { householdId: true } })).map((m) => m.householdId);
  if (!mine.length) return;
  const shared = await prisma.householdMember.count({ where: { householdId: { in: mine }, personId: { in: patientPeople }, status: { in: ["ACTIVE", "AWAITING_CLAIM", "PENDING_CONSENT"] } } });
  if (shared > 0) await alertOnce(`household:${read.actorUserId}:${read.patientId}`, 24 * HOUR, "OWN_HOUSEHOLD", read, {}, now, true);
}
