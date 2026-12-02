import { prisma } from "@/lib/db";

/**
 * Platform console switches (docs/PLATFORM_CONSOLE_DESIGN.md §4, §5.6).
 *
 *   AI_PAUSED    the global AI kill switch: on, every AI path refuses (read on every request, no cache: it bites on
 *                the next request). Pausing is immediate; resuming is a dangerous, two-person action.
 *   MAINTENANCE  maintenance mode: sign-in is refused to every account but the console's, and AI is paused.
 *   REAL_DATA, PHI_ANTHROPIC, PHI_VOYAGE
 *                the console's key to the real-data switch and the per-provider PHI flags: the environment variable
 *                AND this switch must both be on (src/lib/ai/realData.ts asks only once the environment one is on).
 *                Turning one on is a dangerous, two-person action; both default off.
 */
export const SWITCH_KEYS = ["AI_PAUSED", "MAINTENANCE", "REAL_DATA", "PHI_ANTHROPIC", "PHI_VOYAGE"] as const;
export type SwitchKey = (typeof SWITCH_KEYS)[number];

export async function switchOn(key: SwitchKey): Promise<boolean> {
  const row = await prisma.platformSwitch.findUnique({ where: { key }, select: { enabled: true } });
  return row?.enabled === true;
}

export async function allSwitches(): Promise<Record<SwitchKey, { enabled: boolean; updatedAt: Date | null }>> {
  const rows = await prisma.platformSwitch.findMany({ where: { key: { in: [...SWITCH_KEYS] } } });
  return Object.fromEntries(SWITCH_KEYS.map((k) => { const r = rows.find((x) => x.key === k); return [k, { enabled: r?.enabled === true, updatedAt: r?.updatedAt ?? null }]; })) as Record<SwitchKey, { enabled: boolean; updatedAt: Date | null }>;
}

/** AI is paused (the kill switch, or maintenance mode). */
export async function aiPaused(): Promise<boolean> {
  const rows = await prisma.platformSwitch.findMany({ where: { key: { in: ["AI_PAUSED", "MAINTENANCE"] }, enabled: true }, select: { key: true } });
  return rows.length > 0;
}

export class AiPausedError extends Error {
  readonly status = 503;
  readonly code = "AI_PAUSED";
  constructor() { super("The AI assistant is paused by the platform team. Please try again later."); }
}

/** Every AI gateway calls this first. */
export async function assertAiNotPaused(): Promise<void> {
  if (await aiPaused()) throw new AiPausedError();
}
