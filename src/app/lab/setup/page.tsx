import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/getCurrentUser";
import { LabSetupForm } from "@/components/lab/LabScreens";

/** Labs: a verified doctor (the pathologist) sets up a lab (the 10-minute budget, docs/LAB_DESIGN.md §1). */
export default async function LabSetupPage() {
  const user = await getCurrentUser();
  if (!user || user.role !== "DOCTOR") redirect("/hospital-os/login");
  return <LabSetupForm />;
}
