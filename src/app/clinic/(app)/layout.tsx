import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/getCurrentUser";
import { defaultClinicFor } from "@/lib/clinic/context";
import { ClinicShell } from "@/components/clinic/ClinicShell";

/** Clinic first: the clinic's screens, for its staff. A doctor with no clinic yet goes to set-up. */
const CLINIC_ROLES = new Set(["DOCTOR", "FRONT_DESK"]);

export default async function ClinicLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user || !CLINIC_ROLES.has(user.role) || !user.hospitalStaffProfile) redirect("/hospital-os/login");
  if (!(await defaultClinicFor(user.id))) redirect(user.role === "DOCTOR" ? "/clinic/setup" : "/hospital-os");
  return <ClinicShell userName={user.displayName}>{children}</ClinicShell>;
}
