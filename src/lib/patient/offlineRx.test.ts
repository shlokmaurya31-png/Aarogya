import { describe, expect, it } from "vitest";
import { OfflineRxStore, SELF, type Kv } from "./offlineRx";

/** An in-memory store standing in for IndexedDB (values kept as given, like structured clone). */
function memory(): Kv & { raw: Map<string, unknown> } {
  const raw = new Map<string, unknown>();
  return { raw, get: async (k) => raw.get(k) as never, put: async (k, v) => { raw.set(k, v); }, del: async (k) => { raw.delete(k); }, keys: async () => [...raw.keys()] };
}
const RX = [{ facility: "Saket Clinic", lines: [{ name: "Amlodipine", dose: "1" }] }];

describe("offline prescriptions on the phone (clinic pilot (e))", () => {
  it("keeps nothing by default", async () => {
    const kv = memory();
    const s = new OfflineRxStore(kv);
    expect(await s.save(SELF, "You", RX)).toBe(false);
    expect(await s.load(SELF)).toBeUndefined();
    expect([...kv.raw.keys()].filter((k) => k.startsWith("rx:"))).toEqual([]);
  });
  it("keeps the person's own copy once they turn it on, sealed: no medicine, name or clinic readable at rest", async () => {
    const kv = memory();
    const s = new OfflineRxStore(kv);
    await s.setOptIn(SELF, true);
    expect(await s.save(SELF, "You", RX)).toBe(true);
    expect((await s.load<typeof RX>(SELF))?.prescriptions).toEqual(RX);
    const sealed = kv.raw.get(`rx:${SELF}`) as { iv: Uint8Array; data: ArrayBuffer };
    const atRest = Buffer.from(sealed.data).toString("latin1");
    expect(atRest).not.toMatch(/Amlodipine|Saket|You/);
    expect(sealed.iv).toHaveLength(12);
    const key = kv.raw.get("key") as CryptoKey;
    expect(key.extractable).toBe(false);
    expect(Buffer.from((kv.raw.get("optin") as { data: ArrayBuffer }).data).toString("latin1")).not.toContain(SELF);
  });
  it("never keeps a family member's copy unless that member was turned on, one by one", async () => {
    const s = new OfflineRxStore(memory());
    await s.setOptIn(SELF, true);
    expect(await s.save("member-1", "Kamla Devi", RX)).toBe(false);
    await s.setOptIn("member-1", true);
    expect(await s.save("member-1", "Kamla Devi", RX)).toBe(true);
    expect(await s.save("member-2", "Ramesh", RX)).toBe(false);
    await s.save(SELF, "You", RX);
    expect((await s.all()).map((c) => c.who)).toEqual([SELF, "member-1"]);
  });
  it("turning one off deletes their copy at once, and leaves the others", async () => {
    const kv = memory();
    const s = new OfflineRxStore(kv);
    await s.setOptIn(SELF, true);
    await s.setOptIn("member-1", true);
    await s.save(SELF, "You", RX);
    await s.save("member-1", "Kamla Devi", RX);
    await s.setOptIn("member-1", false);
    expect(kv.raw.has("rx:member-1")).toBe(false);
    expect(await s.load("member-1")).toBeUndefined();
    expect(await s.load(SELF)).toBeDefined();
  });
  it("a copy under another key (another sign-in's store) can't be opened", async () => {
    const kv = memory();
    const s = new OfflineRxStore(kv);
    await s.setOptIn(SELF, true);
    await s.save(SELF, "You", RX);
    const copy = kv.raw.get(`rx:${SELF}`);
    const other = memory();
    const s2 = new OfflineRxStore(other);
    await s2.setOptIn(SELF, true);
    other.raw.set(`rx:${SELF}`, copy);
    expect(await s2.load(SELF)).toBeUndefined();
  });
});
