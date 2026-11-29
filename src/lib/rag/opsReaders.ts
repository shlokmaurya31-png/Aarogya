import type { Permission } from "@/lib/auth/permissions";

/**
 * RAG Phase 5, step 5.6 (moved out of opsAsk.ts in Phase 6a, so a screen's
 * permission check can read it without importing the gateway): the
 * operational readers, the screen permission each needs, and the permission
 * that lets it name a patient. See opsAsk.ts.
 */
export type OpsReader = "BEDS" | "QUEUE" | "STOCK" | "CRITICAL";

export const OPS_READERS: Record<OpsReader, { permission: Permission; names?: Permission; words: string[]; link: string }> = {
  BEDS: { permission: "hospital:command-center:view", words: ["bed", "beds", "occupancy", "occupied", "vacant", "icu", "ward capacity", "free beds", "available beds"], link: "/hospital-os/command-center" },
  QUEUE: { permission: "hospital:command-center:view", names: "queue:manage", words: ["queue", "queues", "waiting", "wait", "waits", "token", "tokens", "line"], link: "/hospital-os/queue" },
  STOCK: { permission: "inventory:stock:view", words: ["stock", "stocks", "inventory", "on hand", "in stock", "cylinders", "supply", "supplies"], link: "/hospital-os/inventory" },
  CRITICAL: { permission: "hospital:command-center:view", names: "clinical:chart:read", words: ["critical result", "critical results", "critical value", "critical values", "unacknowledged", "not acknowledged", "critical alerts", "critical alert"], link: "/hospital-os/command-center" },
};
