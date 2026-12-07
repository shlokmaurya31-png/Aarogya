import type { DomainEventConsumer } from "@/lib/events/consumers";
import { fetchGrantedPull } from "@/lib/abdmHiu/pulls";

/**
 * abdm-fetcher (docs/PATIENT_EXPERIENCE_DESIGN.md §6): when a pull's consent is GRANTED, fetch its records once,
 * after the commit (never in the person's request). Idempotent: a pull no longer GRANTED is left alone.
 */
export const abdmFetcher: DomainEventConsumer = {
  name: "abdm-fetcher",
  handles: ["AbdmPullChanged"],
  async handle(event) {
    const p = event.payload as { pullId: string; to: string };
    if (p.to !== "GRANTED") return;
    await fetchGrantedPull(p.pullId);
  },
};
