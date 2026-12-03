import type { DomainEventConsumer } from "@/lib/events/consumers";
import { rollupRecent } from "@/lib/platform/metrics/rollup";

/**
 * Console 2 (§10) — the metrics rollup (bulk lane: MetricsRollupRequested is a bulk contract, so it never delays a
 * live event). Recomputes this hour and the last, today and yesterday; idempotent by construction (rollup.ts).
 */
export const metricsRollup: DomainEventConsumer = {
  name: "metrics-rollup",
  handles: ["MetricsRollupRequested"],
  async handle(event) {
    void event;
    await rollupRecent(new Date());
  },
};
