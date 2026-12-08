import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/getCurrentUser";
import { SetupForm } from "@/components/clinic/SetupForm";

/** Clinic first: a verified doctor sets up a clinic (the 10-minute budget, docs/CLINIC_DESIGN.md §2). */
export default async function ClinicSetupPage() {
  const user = await getCurrentUser();
  if (!user || user.role !== "DOCTOR") redirect("/hospital-os/login");
  return <SetupForm />;
}
