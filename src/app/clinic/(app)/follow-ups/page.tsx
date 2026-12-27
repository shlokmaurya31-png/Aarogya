import { preloadData } from "@/lib/preload";
import { FollowUpsPage } from "@/components/clinic/ClinicPages";

export default function Page() {
  preloadData("/api/clinic/follow-ups?range=week");
  return <FollowUpsPage />;
}
