import { prisma } from "@/lib/db";
import { isDemoFacility } from "./demoFlag";
import type { Letterhead } from "./setup";
import type { ClinicContext } from "./context";

/**
 * Clinic pilot (f) — what the clinic's frame needs to know about the pilot: whether this is the demo clinic (the
 * "Demo" banner on every screen), and the first-run checklist, worked out from what the clinic has actually done (no
 * separate state to keep in step): the profile (the clinic's phone on its letterhead), timings (its sessions), the fee,
 * the first patient and the first prescription. When every step is done the checklist is gone.
 */
export type ChecklistStep = "profile" | "timings" | "fees" | "firstPatient" | "firstPrescription";
export const CHECKLIST: ChecklistStep[] = ["profile", "timings", "fees", "firstPatient", "firstPrescription"];

export async function clinicPilotState(ctx: Pick<ClinicContext, "facilityId">) {
  const [demo, settings, sessions, fee, patients, rx] = await Promise.all([
    isDemoFacility(ctx.facilityId),
    prisma.clinicSettings.findUnique({ where: { facilityId: ctx.facilityId }, select: { letterhead: true } }),
    prisma.doctorScheduleBlock.count({ where: { facilityId: ctx.facilityId } }),
    prisma.practiceLocation.findFirst({ where: { facilityId: ctx.facilityId, feeMinor: { gt: 0 } }, select: { id: true } }),
    prisma.patient.count({ where: { facilityId: ctx.facilityId }, take: 1 }),
    prisma.medicationOrder.findFirst({ where: { encounter: { facilityId: ctx.facilityId } }, select: { id: true } }),
  ]);
  const lh = settings?.letterhead as unknown as Letterhead | undefined;
  const done: Record<ChecklistStep, boolean> = {
    profile: !!lh?.phone, timings: sessions > 0, fees: !!fee, firstPatient: patients > 0, firstPrescription: !!rx,
  };
  const steps = CHECKLIST.map((step) => ({ step, done: done[step] }));
  return { demo, checklist: steps.every((s) => s.done) ? null : steps };
}
