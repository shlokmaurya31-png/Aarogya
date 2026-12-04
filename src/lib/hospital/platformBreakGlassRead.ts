import { prisma } from "@/lib/db";
import { chartFirstPage } from "./chart";

/**
 * Security wave 1: the only clinical reads a platform break-glass makes, kept out of the console's own code (which
 * reads aggregates only): which facility a patient belongs to, and their chart once a grant is active.
 */
export async function patientFacility(patientId: string): Promise<string | null> {
  return (await prisma.patient.findUnique({ where: { id: patientId }, select: { facilityId: true } }))?.facilityId ?? null;
}

export async function breakGlassChart(patientId: string) {
  const patient = await prisma.patient.findUniqueOrThrow({ where: { id: patientId }, select: { id: true, uhid: true, fullName: true, sex: true, dob: true, dobPrecision: true, bloodGroup: true } });
  return { patient, ...(await chartFirstPage(patientId)) };
}
