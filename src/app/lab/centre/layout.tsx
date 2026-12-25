import { getCurrentUser } from "@/lib/auth/getCurrentUser";
import { redirectRetiredPrototype } from "@/lib/auth/retiredPrototype";
import { prisma } from "@/lib/db";
import { defaultCentreFor } from "@/lib/lab/centres";
import { CentreShell } from "@/components/lab/CentreShell";

/** A collection centre's screen, for its team (a member of the lab's team placed at the centre). */
const LAB_ROLES = new Set(["DOCTOR", "LAB_TECHNICIAN", "FRONT_DESK"]);

export default async function CentreLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user || !LAB_ROLES.has(user.role) || !user.hospitalStaffProfile) return redirectRetiredPrototype();
  const centre = await defaultCentreFor(user.id);
  if (!centre) return redirectRetiredPrototype();
  const f = await prisma.facility.findUniqueOrThrow({ where: { id: centre }, select: { name: true } });
  return <CentreShell centreName={f.name}>{children}</CentreShell>;
}
