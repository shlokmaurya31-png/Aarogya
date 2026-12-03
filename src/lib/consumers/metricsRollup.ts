import type { DomainEventConsumer } from "@/lib/events/consumers";
import { rollupRecent } from "@/lib/platform/metrics/rollup";
import { importVercel } from "@/lib/platform/vercel";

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
    // Console 3: Vercel's deploys, errors and latency, when a read-only token is set (a no-op otherwise).
    await importVercel();
  },
};
