import { TodayBoard } from "@/components/clinic/TodayBoard";
import { preloadData } from "@/lib/preload";

/** Clinic first: the day's tokens, the walk-in form, and each token's next step. */
export default function ClinicTodayPage() {
  preloadData("/api/clinic/today");
  return <TodayBoard />;
}
