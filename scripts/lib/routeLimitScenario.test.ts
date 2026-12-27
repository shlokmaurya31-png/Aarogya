import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The rate-limit gate's scenario must give the same result wherever the real clock is in a minute (it failed on main when
 * the minute turned during L2: the count started again). The limiter is the app's own (limitRoute, rateLimit); the
 * store below keeps its SQL's fixed-window rule: a new window start begins again at 1.
 */
const buckets = new Map<string, { windowStart: number; count: number }>();
let ip = "", user: string | null = null;
vi.mock("@/lib/db", () => ({
  prisma: {
    $queryRaw: async (_: TemplateStringsArray, key: string, windowStart: Date) => {
      const b = buckets.get(key);
      const count = b && b.windowStart === windowStart.getTime() ? b.count + 1 : 1;
      buckets.set(key, { windowStart: windowStart.getTime(), count });
      return [{ count }];
    },
  },
}));
vi.mock("@/lib/safeLog", () => ({ logError: () => undefined }));
vi.mock("@/lib/platform/rateLimitHits", () => ({ countRateLimitHit: () => undefined }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": ip }) }));
vi.mock("@/lib/auth/session", () => ({ getSession: async () => (user ? { userId: user } : null) }));

import { AI_ROUTE_LIMITS, limitRoute, SIGN_IN_ROUTE_LIMITS, type RouteLimits } from "@/lib/auth/routeLimit";
import { routeLimitScenario } from "./routeLimitScenario";
import { frozenRateLimitClock } from "./testClock";

const VERIFY = "postgresql://aarogya:aarogya@localhost:5432/aarogya_verify";
/** Each request takes this long, as in CI (about 390 requests in 4.3 s). */
const REQUEST_MS = 11;
async function send(name: string, limits: RouteLimits, from: string, as: string | null) {
  vi.setSystemTime(Date.now() + REQUEST_MS);
  ip = from; user = as;
  const r = await limitRoute(name, limits);
  return { status: r?.status ?? 200, retryAfter: r?.headers.get("retry-after") ?? null };
}
async function failedSteps(): Promise<string[]> {
  const failed: string[] = [];
  await routeLimitScenario({
    aiMe: (from, as) => send("ai.me", AI_ROUTE_LIMITS, from, as ?? null),
    adminSignIn: async (from) => (await send("admin-auth", SIGN_IN_ROUTE_LIMITS, from, null)).status,
    register: async (from) => (await send("student.register", SIGN_IN_ROUTE_LIMITS, from, null)).status,
  }, (n) => `10.200.${n >> 8 & 255}.${n & 255}`, (name, ok) => { if (!ok) failed.push(name.slice(0, 2)); });
  return failed;
}

/** Where the run starts, and the step the turning minute (or quarter of an hour) falls in. */
const STARTS: [string, string][] = [
  ["2026-12-25T22:23:59.000Z", "L1"], // 59 seconds past: the minute turns after about 90 requests of L1
  ["2026-12-25T22:23:57.000Z", "L2"], // as on main: it turns during L2
  ["2026-12-25T22:29:56.350Z", "L4"], // the sign-in routes' 15-minute window turns during L4
];

describe("the rate-limit gate's scenario against the clock", () => {
  beforeEach(() => { buckets.clear(); vi.useFakeTimers({ toFake: ["Date"] }); vi.stubEnv("DATABASE_URL", VERIFY); vi.stubEnv("TRUSTED_PROXY_HOPS", "1"); });
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

  it.each(STARTS)("started at %s it passes every step, across the boundary", async (at) => {
    vi.setSystemTime(new Date(at));
    const window = Math.floor(Date.now() / 60_000);
    for (const [k, v] of Object.entries(frozenRateLimitClock())) vi.stubEnv(k, v);
    expect(await failedSteps()).toEqual([]);
    expect(Math.floor(Date.now() / 60_000)).toBeGreaterThan(window); // the real clock did cross
  });
  it("passes the same at the start of a minute, with nothing to cross", async () => {
    vi.setSystemTime(new Date("2026-12-25T22:23:01.000Z"));
    for (const [k, v] of Object.entries(frozenRateLimitClock())) vi.stubEnv(k, v);
    expect(await failedSteps()).toEqual([]);
  });
  it.each(STARTS)("started at %s on the running clock (as the gate was), %s fails: the case is real", async (at, step) => {
    vi.setSystemTime(new Date(at));
    expect(await failedSteps()).toEqual([step]);
  });
});
