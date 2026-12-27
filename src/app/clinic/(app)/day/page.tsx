import { preloadData } from "@/lib/preload";
import { DayPage } from "@/components/clinic/ClinicPages";

export default function Page() {
  preloadData("/api/clinic/day", "/api/clinic/reports");
  return <DayPage />;
}
