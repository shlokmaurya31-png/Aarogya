import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { peopleWhoOpened } from "@/lib/patient/personHome";
import { appNow } from "@/lib/time/clock";

/**
 * Clinic pilot (f) — the pilot's numbers for the console: aggregates only, the demo organisations left out, and any
 * figure built on fewer than five clinics, doctors or patients shown as "<5" (never the small number, never a name).
 *
 *   clinics set up / active      clinics with their settings / those with a prescription in the last 7 days
 *   prescriptions per clinic/day the last 7 days' prescriptions (a visit with medicines) over the clinics set up × 7
 *   signup to first prescription the median hours from the doctor's account to their clinic's first prescription
 *   lab orders                   doctors' lab orders from these clinics, the last 30 days
 *   patients who opened theirs   people who opened a "prescription ready" notice, the last 30 days
 *   doctors' weekly return       of the doctors who prescribed in the week before last, the share who did last week
 */
export const SUPPRESS_BELOW = 5;
export type Figure = { value: string; suppressed: boolean };

export const count = (n: number): Figure => (n > 0 && n < SUPPRESS_BELOW ? { value: "<5", suppressed: true } : { value: String(n), suppressed: false });
/** A figure derived from a population of `base`: hidden when the base is under five. */
export const derived = (base: number, value: number | null, fmt: (v: number) => string): Figure =>
  base < SUPPRESS_BELOW || value === null ? { value: "<5", suppressed: true } : { value: fmt(value), suppressed: false };

const DAY = 86_400_000;

type Ev = { facilityId: string | null; actorUserId: string | null; aggregateId: string; occurredAt: Date; payload: unknown };
const events = (eventType: string, where: Prisma.DomainEventOutboxWhereInput = {}): Promise<Ev[]> =>
  prisma.domainEventOutbox.findMany({ where: { eventType, ...where }, select: { facilityId: true, actorUserId: true, aggregateId: true, occurredAt: true, payload: true }, orderBy: { seq: "asc" }, take: 200_000 });

/**
 * Read from the event log (ids and times only, never a clinical or person table: the console's rule), plus one count
 * from the patient module. A prescription is a PrescriptionSigned event; its doctor the actor; the doctor's signup
 * their DoctorRegistered event; their clinic the ClinicSetUp event that names them.
 */
export async function pilotMetrics(now: Date = appNow()) {
  const facilities = await prisma.facility.findMany({ where: { kind: "CLINIC", organization: { demo: false } }, select: { id: true } });
  const real = new Set(facilities.map((f) => f.id));
  const setUps = (await events("ClinicSetUp")).filter((e) => e.facilityId && real.has(e.facilityId));
  const ids = [...new Set(setUps.map((e) => e.facilityId!))];
  const since7 = new Date(now.getTime() - 7 * DAY), since14 = new Date(now.getTime() - 14 * DAY), since30 = new Date(now.getTime() - 30 * DAY);

  const rx = await events("PrescriptionSigned", { facilityId: { in: ids } });
  const recent = rx.filter((e) => e.occurredAt >= since14 && e.occurredAt <= now);
  const last7 = recent.filter((e) => e.occurredAt >= since7);
  const prior7 = recent.filter((e) => e.occurredAt < since7);
  const active = new Set(last7.map((e) => e.facilityId));

  // Signup to first prescription: per clinic, its doctor's registration to the clinic's first signed prescription.
  const firstRx = new Map<string, Date>();
  for (const e of rx) if (!firstRx.has(e.facilityId!)) firstRx.set(e.facilityId!, e.occurredAt);
  const registered = new Map<string, Date>();
  for (const e of await events("DoctorRegistered")) registered.set(String((e.payload as { doctorId?: string }).doctorId ?? e.aggregateId), e.occurredAt);
  const hours = setUps.flatMap((e) => {
    const at = firstRx.get(e.facilityId!), signup = registered.get(String((e.payload as { doctorId?: string }).doctorId));
    return at && signup ? [(at.getTime() - signup.getTime()) / 3_600_000] : [];
  }).sort((a, b) => a - b);

  const labOrders = (await events("LabRequisitionChanged", { facilityId: { in: ids }, occurredAt: { gte: since30 } }))
    .filter((e) => (e.payload as { from?: unknown; to?: unknown }).from === null && (e.payload as { to?: unknown }).to === "REQUESTED").length;
  const opened = await peopleWhoOpened("PRESCRIPTION_READY", since30);
  const before = new Set(prior7.map((e) => e.actorUserId)), after = new Set(last7.map((e) => e.actorUserId));
  const returned = [...before].filter((s) => after.has(s)).length;

  return {
    generatedAt: now.toISOString(),
    clinicsSetUp: count(ids.length),
    clinicsActive: count(active.size),
    prescriptionsPerClinicPerDay: derived(ids.length, ids.length ? last7.length / (ids.length * 7) : null, (v) => v.toFixed(1)),
    signupToFirstPrescriptionHours: derived(hours.length, hours.length ? hours[Math.floor(hours.length / 2)] : null, (v) => v.toFixed(1)),
    labOrders30d: count(labOrders),
    patientsOpenedPrescription30d: count(opened),
    doctorsWeeklyReturn: derived(before.size, before.size ? returned / before.size : null, (v) => `${Math.round(v * 100)}%`),
  };
}
