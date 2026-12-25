import type { DomainEventConsumer } from "@/lib/events/consumers";
import { rollupRecent } from "@/lib/platform/metrics/rollup";
import { importVercel } from "@/lib/platform/vercel";
import { importGithub } from "@/lib/platform/engineering";
import { runDueSchedules } from "@/lib/platform/reports/service";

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
    // Command centre §18.7: CI runs and open PRs from GitHub, when a read-only token is set (a no-op otherwise).
    await importGithub();
    // §19: scheduled reports due this hour go to the archive, and their recipients are told (a link, never the report).
    await runDueSchedules();
  },
};
