import { beforeEach, describe, expect, it, vi } from "vitest";

/** A webhook only ever touches payment attempts and payments of its own provider. */
const calls: { model: string; where: unknown }[] = [];
const model = (name: string) => new Proxy({}, { get: (_t, op) => async (args: { where?: unknown } = {}) => { calls.push({ model: `${name}.${String(op)}`, where: args.where }); return op === "updateMany" ? { count: 1 } : null; } });
const tx = new Proxy({}, { get: (_t, k) => (k === "$executeRaw" ? async () => 1 : model(String(k))) });
vi.mock("@/lib/db", () => ({ prisma: new Proxy({}, { get: (_t, k) => (k === "$transaction" ? async (fn: (t: unknown) => unknown) => fn(tx) : k === "$executeRaw" ? async () => 1 : model(String(k))) }) }));
vi.mock("@/lib/auth/audit", () => ({ recordAuditEvent: async () => undefined }));
vi.mock("./provider", () => ({ getProvider: () => ({ verifyWebhook: () => true, parseWebhook: (p: string) => JSON.parse(p) }) }));

describe("webhook lookups are scoped to the webhook's provider", () => {
  beforeEach(() => { calls.length = 0; });
  for (const type of ["payment.captured", "payment.failed"]) {
    it(`${type}: the attempt lookup filters by providerKind`, async () => {
      const { ingestWebhook } = await import("./webhooks");
      await ingestWebhook({ providerKind: "FAKE", payload: JSON.stringify({ externalEventId: `e-${type}`, eventType: type, providerResourceRef: "order_123" }), signature: "x" }).catch(() => undefined);
      const lookups = calls.filter((c) => c.model.startsWith("billingPaymentAttempt.find"));
      expect(lookups.length).toBeGreaterThan(0);
      for (const l of lookups) expect(l.where).toMatchObject({ providerKind: "FAKE" });
    });
  }
  it("payment.captured by payment reference: the payment lookup filters by providerKind", async () => {
    const { ingestWebhook } = await import("./webhooks");
    await ingestWebhook({ providerKind: "FAKE", payload: JSON.stringify({ externalEventId: "e-pay", eventType: "payment.captured", providerPaymentRef: "pay_123" }), signature: "x" }).catch(() => undefined);
    const lookups = calls.filter((c) => c.model.startsWith("billingPayment.find"));
    expect(lookups.length).toBeGreaterThan(0);
    for (const l of lookups) expect(l.where).toMatchObject({ providerKind: "FAKE" });
  });
});
