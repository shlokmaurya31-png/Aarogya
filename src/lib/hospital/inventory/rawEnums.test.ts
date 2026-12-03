import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { createAdjustment } from "./adjustment";
import { recordWaste } from "./waste";

/**
 * Inventory reasons are checked against their enums before any SQL is sent, and every value travels as a bound
 * parameter: a reason carrying SQL is refused, and a valid one never appears in the SQL text.
 */
const F = "fac-1";
function stubTx() {
  const raws: Prisma.Sql[] = [];
  const row = { id: "x", facilityId: F, status: "POSTED", quantity: 1, quantityDelta: 1, itemId: "i", lotId: "l", locationId: "loc", reason: "EXPIRED", unit: "EACH", baseUnit: "EACH" };
  const model = new Proxy({}, { get: () => async () => row });
  const tx = new Proxy({}, {
    get: (_t, k) => (k === "$executeRaw" ? async (q: TemplateStringsArray | Prisma.Sql, ...v: unknown[]) => { raws.push(Array.isArray(q) ? Prisma.sql(q as TemplateStringsArray, ...v) : (q as Prisma.Sql)); return 1; } : k === "$queryRaw" ? async () => [] : model),
  });
  return { tx: tx as never, raws };
}
const evil = "EXPIRED'||(SELECT pg_sleep(5))||'";
const base = { facilityId: F, itemId: "i", lotId: "l", locationId: "loc", requestedByStaffId: "s", actorUserId: "u", idempotencyKey: "k" };

describe("inventory reasons are enums, sent as bound parameters", () => {
  it("a waste reason that isn't a WasteReason is refused before any SQL", async () => {
    const { tx, raws } = stubTx();
    await expect(recordWaste(tx, { ...base, quantity: 1, reason: evil as never })).rejects.toThrow(/reason/i);
    expect(raws).toHaveLength(0);
  });
  it("an adjustment reason that isn't an AdjustmentReason is refused before any SQL", async () => {
    const { tx, raws } = stubTx();
    await expect(createAdjustment(tx, { ...base, quantityDelta: 1, reason: evil as never })).rejects.toThrow(/reason/i);
    expect(raws).toHaveLength(0);
  });
  it("a valid reason is a bound parameter, never part of the SQL text", async () => {
    const { tx, raws } = stubTx();
    await recordWaste(tx, { ...base, quantity: 1, reason: "EXPIRED" }).catch(() => undefined);
    expect(raws.length).toBeGreaterThan(0);
    expect(raws[0].sql).not.toContain("EXPIRED");
    expect(raws[0].values).toContain("EXPIRED");
  });
});
