import { countRateLimitHit } from "@/lib/platform/rateLimitHits";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { logError } from "@/lib/safeLog";
import { rateLimitNow } from "@/lib/time/clock";

/**
 * Security wave 1: rate limits counted in the database, so every server instance shares them (no in-memory per-instance
 * limit, no Redis). One row per limiter key (the sha-256 of the key: no email or address is stored), a fixed window
 * counted with one atomic INSERT … ON CONFLICT DO UPDATE. If the database can't answer, the request is refused (fail
 * closed). Expired rows are purged by the tick (purgeRateLimitBuckets).
 */
export interface RateLimitResult {
  allowed: boolean;
  /** Milliseconds until the window ends (0 when allowed). */
  retryAfterMs: number;
}

export const bucketKey = (key: string) => createHash("sha256").update(key).digest("hex");

export async function rateLimit(key: string, limit: number, windowMs: number, now = rateLimitNow()): Promise<RateLimitResult> {
  const r = await rateLimitInner(key, limit, windowMs, now);
  if (!r.allowed) countRateLimitHit(key); // command centre §18.5: the key's prefix only
  return r;
}

async function rateLimitInner(key: string, limit: number, windowMs: number, now: number): Promise<RateLimitResult> {
  const windowStart = new Date(Math.floor(now / windowMs) * windowMs);
  const expiresAt = new Date(windowStart.getTime() + windowMs);
  try {
    const [row] = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO "RateLimitBucket" ("key", "windowStart", "count", "expiresAt") VALUES (${bucketKey(key)}, ${windowStart}, 1, ${expiresAt})
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE WHEN "RateLimitBucket"."windowStart" = EXCLUDED."windowStart" THEN "RateLimitBucket"."count" + 1 ELSE 1 END,
        "windowStart" = EXCLUDED."windowStart",
        "expiresAt" = GREATEST(EXCLUDED."expiresAt", COALESCE("RateLimitBucket"."blockedUntil", EXCLUDED."expiresAt"))
      RETURNING "count"`;
    const allowed = Number(row.count) <= limit;
    return { allowed, retryAfterMs: allowed ? 0 : Math.max(1, expiresAt.getTime() - now) };
  } catch (err) {
    logError("rateLimit.store", err);
    return { allowed: false, retryAfterMs: windowMs };
  }
}

/** Forgets a key's count (after a successful sign-in, a password reset). */
export async function resetRateLimit(key: string): Promise<void> {
  await prisma.rateLimitBucket.deleteMany({ where: { key: bucketKey(key) } });
}

/** The tick: counters whose window and any block have ended. */
export async function purgeRateLimitBuckets(now = new Date()): Promise<number> {
  return (await prisma.rateLimitBucket.deleteMany({ where: { expiresAt: { lt: now }, OR: [{ blockedUntil: null }, { blockedUntil: { lt: now } }] } })).count;
}

/**
 * Security wave 1: the client's address, trusted only from where the platform says it comes from (docs/RUNBOOK.md §10):
 *   - on Vercel (VERCEL=1): Vercel's own x-vercel-forwarded-for (set by its edge, never by the client);
 *   - behind proxies we run (TRUSTED_PROXY_HOPS=n): the X-Forwarded-For entry n hops from the right, so anything a
 *     client prepends is ignored;
 *   - otherwise: "unknown" (one shared bucket), never a value the client typed.
 */
export function clientIp(headers: Headers, env: Record<string, string | undefined> = process.env): string {
  if (env.VERCEL === "1") {
    const v = headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
    return v || "unknown";
  }
  const hops = Number(env.TRUSTED_PROXY_HOPS ?? "0");
  if (Number.isInteger(hops) && hops > 0) {
    const chain = (headers.get("x-forwarded-for") ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    return chain.length >= hops ? chain[chain.length - hops] : "unknown";
  }
  return "unknown";
}
