import { AiUsageReport } from "@/components/hospital-os/AiUsageReport";
import { FacilityAiSwitch } from "@/components/hospital-os/FacilityAiSwitch";

/** RAG Phase 4, step 4.5 — AI usage for the organisation's or the facility's administrator. */
export default function AiUsagePage() {
  // RAG Phase 8b, 2d: the switch shows only to those who may use it (its GET answers 403 otherwise).
  return <><FacilityAiSwitch /><AiUsageReport /></>;
}
