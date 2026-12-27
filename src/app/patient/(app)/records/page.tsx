import { RecordsScreen } from "@/components/patient-portal/RecordsScreen";
import { preloadData } from "@/lib/preload";

export default function RecordsPage() {
  preloadData("/api/patient/records", "/api/patient/person/overview");
  return <RecordsScreen />;
}
