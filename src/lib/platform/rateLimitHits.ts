/**
 * Command centre §18.5: rate-limit refusals counted per key PREFIX per hour ("login", "console", "share"…). The rest of
 * the key (an address, an account, an email) is never kept: a prefix that isn't a plain word is counted as "other".
 * Batched, and it never throws.
 */
const pending = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | null = null;
const enabled = () => typeof process !== "undefined" && process.env.NEXT_RUNTIME !== "edge" && !process.env.VITEST;

export function prefixOf(key: string): string {
  const p = String(key ?? "").split(":")[0];
  return /^[a-z][a-z0-9._-]{0,40}$/i.test(p) ? p.toLowerCase() : "other";
}

export function countRateLimitHit(key: string): void {
  if (!enabled()) return;
  const p = prefixOf(key);
  pending.set(p, (pending.get(p) ?? 0) + 1);
  if (!timer) { timer = setTimeout(() => { timer = null; void flushRateLimitHits(); }, 3000); (timer as { unref?: () => void }).unref?.(); }
}

export async function flushRateLimitHits(): Promise<number> {
  if (!pending.size) return 0;
  const batch = [...pending]; pending.clear();
  const hour = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000);
  try {
    const { prisma } = await import("@/lib/db");
    for (const [prefix, n] of batch) await prisma.rateLimitHit.upsert({ where: { prefix_hour: { prefix, hour } }, create: { prefix, hour, hits: n }, update: { hits: { increment: n } } });
  } catch { /* never fail the request over a counter */ }
  return batch.length;
}
