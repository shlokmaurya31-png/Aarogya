import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { clientIp, rateLimit } from "./rateLimit";
import { getSession } from "./session";

/**
 * RAG Phase 7 (app-wide) — a rate limit at the door of every AI and sign-in route, per client address and (when signed
 * in) per user, through the existing limiter (src/lib/auth/rateLimit.ts: in-memory, or the Upstash store already
 * configured; no new Redis use). The AI's own per-user minute, day and concurrency limits (rag/ask.ts LIMITS) still
 * apply behind it; this one also stops one address spreading requests across many accounts.
 */
export type RouteLimits = { perUser?: readonly [number, number]; perIp: readonly [number, number] };
/** AI routes: generous per user (the AI's own limits are tighter), and per address for many accounts behind one. */
export const AI_ROUTE_LIMITS: RouteLimits = { perUser: [60, 60_000], perIp: [240, 60_000] };
/** Sign-in and account creation: per address, 15-minute windows (the login route keeps its own per-account limit too). */
export const SIGN_IN_ROUTE_LIMITS: RouteLimits = { perIp: [30, 15 * 60_000] };

export async function limitRoute(name: string, limits: RouteLimits): Promise<NextResponse | null> {
  const ip = clientIp(await headers());
  const byIp = await rateLimit(`route:${name}:ip:${ip}`, limits.perIp[0], limits.perIp[1]);
  if (!byIp.allowed) return tooMany(byIp.retryAfterMs);
  if (limits.perUser) {
    const session = await getSession();
    if (session) {
      const byUser = await rateLimit(`route:${name}:user:${session.userId}`, limits.perUser[0], limits.perUser[1]);
      if (!byUser.allowed) return tooMany(byUser.retryAfterMs);
    }
  }
  return null;
}

function tooMany(retryAfterMs: number): NextResponse {
  return NextResponse.json({ error: "Too many requests. Try again shortly." }, { status: 429, headers: { "Retry-After": String(Math.max(1, Math.ceil(retryAfterMs / 1000))) } });
}
