/**
 * Platform console — test setup: the console's key to the real-data switch (and a provider's PHI flag), for a gate
 * that tests the real-data path with its environment variable on. The local verify database only; production
 * defaults stay off (two people turn them on in the console).
 */
import { prisma } from "../../src/lib/db";

export async function consoleSwitchForTests(key: "REAL_DATA" | "PHI_ANTHROPIC" | "PHI_VOYAGE", enabled = true): Promise<void> {
  await prisma.platformSwitch.upsert({ where: { key }, create: { key, enabled }, update: { enabled } });
}
