import { beforeEach, describe, expect, it, vi } from "vitest";

/** One owner (no one else can approve): a fresh authenticator code, a 1-hour wait, and an email; nothing reads before. */
const rows: Record<string, Record<string, unknown>> = {};
const mails: { to: string }[] = [];
let codeOk = true;
vi.mock("@/lib/db", () => {
  const bg = {
    create: async ({ data }: { data: Record<string, unknown> }) => { const r = { id: "bg1", approverUserId: null, createdAt: new Date(), ...data }; rows.bg1 = r; return r; },
    findUnique: async () => rows.bg1 ?? null,
  };
  return { prisma: { platformBreakGlass: bg, $transaction: async (fn: (tx: unknown) => unknown) => fn({ platformBreakGlass: bg }) } };
});
vi.mock("./access", () => ({ ConsoleError: class extends Error { constructor(public status: number, public code: string, msg?: string) { super(msg ?? code); } }, may: () => true, otherApprovers: async () => [] }));
vi.mock("./audit", () => ({ writeAuditRow: async () => "audit1", consoleEvent: () => ({ aggregateId: "a", payload: {} }) }));
vi.mock("@/lib/events/emit", () => ({ emitDomainEvent: async () => undefined }));
vi.mock("@/lib/auth/totp", () => ({ verifyTotp: async () => codeOk }));
let passkeyEnrolled = false;
vi.mock("./passkeys", () => ({ hasPasskey: async () => passkeyEnrolled, verifyStepUp: async (_a: unknown, _k: string, _p: unknown, assertion: unknown) => { if (!assertion) throw Object.assign(new Error("PASSKEY_REQUIRED"), { code: "PASSKEY_REQUIRED" }); return "cred"; } }));
vi.mock("@/lib/email/send", () => ({ sendEmail: async (m: { to: string }) => { mails.push(m); return { delivered: true }; } }));
vi.mock("@/lib/audit/recordAccess", () => ({ recordStaffAccess: async () => undefined }));
vi.mock("@/lib/hospital/platformBreakGlassRead", () => ({ patientFacility: async () => "fac-1", breakGlassChart: async () => ({ patient: { id: "p1" } }) }));

const owner = { userId: "u-owner", role: "PLATFORM_OWNER" as const, memberId: "m1", email: "owner@example.invalid", displayName: "Owner" };

describe("single-owner break-glass", () => {
  beforeEach(() => { delete rows.bg1; mails.length = 0; codeOk = true; });
  it("needs a fresh authenticator code", async () => {
    codeOk = false;
    const { requestBreakGlass } = await import("./breakGlass");
    await expect(requestBreakGlass(owner, { patientId: "p1", reason: "A long enough reason for the request" })).rejects.toThrow(/code/i);
  });
  it("with a passkey enrolled, needs it too (command centre single-owner mode)", async () => {
    codeOk = true; passkeyEnrolled = true;
    const { requestBreakGlass } = await import("./breakGlass");
    await expect(requestBreakGlass(owner, { patientId: "p1", reason: "A long enough reason for the request", code: "123456" })).rejects.toThrow(/PASSKEY_REQUIRED/);
    passkeyEnrolled = false;
  });
  it("opens only after a 1-hour wait, with an email to the owner; no read before", async () => {
    const { requestBreakGlass, readBreakGlassChart, SINGLE_OWNER_WAIT_MS } = await import("./breakGlass");
    const t = Date.now();
    const g = await requestBreakGlass(owner, { patientId: "p1", reason: "A long enough reason for the request", code: "123456" });
    expect(g.mode).toBe("SINGLE_OWNER");
    expect(new Date(g.activatesAt!).getTime() - t).toBeGreaterThanOrEqual(SINGLE_OWNER_WAIT_MS - 5_000);
    expect(mails.some((m) => m.to === owner.email)).toBe(true);
    await expect(readBreakGlassChart(owner, "bg1")).rejects.toThrow(/open/i);
  });
});
