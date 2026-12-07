import { getCurrentUser } from "@/lib/auth/getCurrentUser";
import { redirectRetiredPrototype } from "@/lib/auth/retiredPrototype";
import { prisma } from "@/lib/db";
import { defaultLabFor } from "@/lib/lab/context";
import { LabShell } from "@/components/lab/LabScreens";

/**
 * Labs: the lab's screens, for its team. /lab was a retired prototype URL: anyone who isn't on a lab's team still
 * goes where it sent them (redirectRetiredPrototype: signed out → /login, a doctor → their workspace, others → their
 * portal). A doctor sets up a lab at /lab/setup.
 */
const LAB_ROLES = new Set(["DOCTOR", "LAB_TECHNICIAN", "FRONT_DESK"]);

export default async function LabLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user || !LAB_ROLES.has(user.role) || !user.hospitalStaffProfile) return redirectRetiredPrototype();
  const lab = await defaultLabFor(user.id);
  if (!lab) return redirectRetiredPrototype();
  const f = await prisma.facility.findUniqueOrThrow({ where: { id: lab }, select: { name: true } });
  return <LabShell userName={user.displayName} labName={f.name}>{children}</LabShell>;
}
