import { beforeEach, describe, expect, it, vi } from "vitest";

/** The rate limiter counts in the database (shared by every server instance), fails closed and never stores a raw key. */
const store = new Map<string, number>();
let failing = false;
const seenKeys: string[] = [];
vi.mock("@/lib/db", () => ({
  prisma: {
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      if (failing) throw new Error("database unavailable");
      const key = values[0] as string; seenKeys.push(key);
      const n = (store.get(key) ?? 0) + 1; store.set(key, n);
      return [{ count: n }];
    },
    rateLimitBucket: { deleteMany: async ({ where }: { where: { key: string } }) => { store.delete(where.key); return { count: 1 }; } },
  },
}));
vi.mock("@/lib/safeLog", () => ({ logError: () => undefined }));

import { clientIp, rateLimit, resetRateLimit } from "./rateLimit";

describe("rateLimit (database-backed)", () => {
  beforeEach(() => { store.clear(); failing = false; seenKeys.length = 0; });
  it("allows up to the limit, then refuses until the window ends", async () => {
    const now = 1_000_000;
    expect((await rateLimit("k", 2, 60_000, now)).allowed).toBe(true);
    expect((await rateLimit("k", 2, 60_000, now)).allowed).toBe(true);
    const r = await rateLimit("k", 2, 60_000, now);
    expect(r.allowed).toBe(false);
    expect(r.retryAfterMs).toBe(Math.floor(now / 60_000) * 60_000 + 60_000 - now);
  });
  it("forgets a key on reset", async () => {
    await rateLimit("k", 1, 60_000);
    await resetRateLimit("k");
    expect((await rateLimit("k", 1, 60_000)).allowed).toBe(true);
  });
  it("refuses when the store can't answer (fails closed)", async () => {
    failing = true;
    expect((await rateLimit("k", 100, 60_000)).allowed).toBe(false);
  });
  it("stores only a hash of the key (no email or address)", async () => {
    await rateLimit("login:email:someone@example.com", 5, 60_000);
    expect(seenKeys[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(seenKeys[0]).not.toContain("someone");
  });
});

describe("clientIp", () => {
  // Security wave 1: the address is no longer the first X-Forwarded-For entry (a client can type it); the trust model
  // is tested in clientIp.test.ts.
  it("never takes a client-typed address without a declared platform or proxy", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "1.1.1.1, 10.0.0.1" }), {})).toBe("unknown");
    expect(clientIp(new Headers({ "x-real-ip": "2.2.2.2" }), {})).toBe("unknown");
    expect(clientIp(new Headers(), {})).toBe("unknown");
  });
});

