import { getCurrentUser } from "@/lib/auth/getCurrentUser";
import { prisma } from "@/lib/db";
import { defaultLabFor } from "@/lib/lab/context";
import { LabSettingsScreen } from "@/components/lab/LabScreens";

/** Tests, prices and the team. Only the lab's admin changes them; the API enforces it. */
export default async function Page() {
  const user = await getCurrentUser();
  const lab = user ? await defaultLabFor(user.id) : null;
  const m = user && lab ? await prisma.facilityMembership.findFirst({ where: { userId: user.id, facilityId: lab, status: "ACTIVE" }, select: { isAdmin: true } }) : null;
  return <LabSettingsScreen admin={!!m?.isAdmin} />;
}
