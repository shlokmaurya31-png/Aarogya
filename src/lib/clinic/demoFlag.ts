import { prisma } from "@/lib/db";

/** Clinic pilot (f): is this facility in a demo organisation (synthetic data, nothing leaves, "Demo" on screen)? */
export async function isDemoFacility(facilityId: string | null | undefined): Promise<boolean> {
  if (!facilityId) return false;
  const f = await prisma.facility.findUnique({ where: { id: facilityId }, select: { organization: { select: { demo: true } } } });
  return f?.organization?.demo === true;
}
