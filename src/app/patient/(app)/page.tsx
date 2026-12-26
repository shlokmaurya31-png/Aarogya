import { getCurrentUser } from "@/lib/auth/getCurrentUser";
import { PatientHome } from "@/components/patient-portal/PatientHome";

export default async function PatientHomePage() {
  // The layout has already turned away anyone who isn't a signed-in patient.
  return <PatientHome accountName={(await getCurrentUser())?.displayName ?? ""} />;
}
