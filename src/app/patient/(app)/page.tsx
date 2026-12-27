import { getCurrentUser } from "@/lib/auth/getCurrentUser";
import { PatientHome } from "@/components/patient-portal/PatientHome";
import { preloadData } from "@/lib/preload";

export default async function PatientHomePage() {
  // The layout has already turned away anyone who isn't a signed-in patient.
  preloadData("/api/patient/home", "/api/patient/person/overview");
  return <PatientHome accountName={(await getCurrentUser())?.displayName ?? ""} />;
}
