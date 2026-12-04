import { beforeEach, describe, expect, it, vi } from "vitest";

/** getSession refuses a cookie from before the account's last revocation (tokenVersion), and takes the role from the database. */
const jar = new Map<string, string>();
const db = { tokenVersion: 0, role: "DOCTOR" as string };
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "user-agent": "vitest" }), cookies: async () => ({ get: (k: string) => (jar.has(k) ? { value: jar.get(k) } : undefined), set: (k: string, v: string) => { jar.set(k, v); }, delete: (k: string) => { jar.delete(k); } }) }));
vi.mock("@/lib/db", () => ({
  prisma: {
    user: { findUnique: async () => ({ tokenVersion: db.tokenVersion, role: db.role }) },
    userSession: { create: async () => ({}), findUnique: async () => ({ id: "s1", revokedAt: null, expiresAt: new Date(Date.now() + 3_600_000), lastSeenAt: new Date(), wardDeviceId: null }), update: async () => ({}) },
  },
}));

describe("getSession and the account's token version", () => {
  beforeEach(() => { jar.clear(); db.tokenVersion = 0; db.role = "DOCTOR"; vi.stubEnv("AUTH_SECRET", "a-test-secret-for-session-version-0123456789"); });
  it("accepts a cookie of the current version", async () => {
    const { createSession, getSession } = await import("./session");
    await createSession("u1", "DOCTOR");
    expect((await getSession())?.userId).toBe("u1");
  });
  it("refuses a cookie from before a revocation (tokenVersion bumped)", async () => {
    const { createSession, getSession } = await import("./session");
    await createSession("u1", "DOCTOR");
    db.tokenVersion = 1;
    expect(await getSession()).toBeNull();
  });
  it("takes the role from the database, not the cookie", async () => {
    const { createSession, getSession } = await import("./session");
    await createSession("u1", "DOCTOR");
    db.role = "NURSE";
    expect((await getSession())?.role).toBe("NURSE");
  });
});
