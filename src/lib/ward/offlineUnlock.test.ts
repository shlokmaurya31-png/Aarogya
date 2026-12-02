import { scryptSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { deriveVerifier, MAX_OFFLINE_TRIES, onlineUnlockSucceeded, refreshVerifier, rememberVerifier, strongEnough, unlockOffline, type IssuedVerifier, type StoredVerifier, type UnlockStore } from "./offlineUnlock";

// Real parameters cost ~0.3 s per derivation here; the logic tests use a small N via a weaker issue checked separately.
const issue = (over: Partial<IssuedVerifier> = {}): IssuedVerifier => ({ id: "v1", salt: "a1b2c3d4e5f60718293a4b5c6d7e8f90", logN: 15, r: 8, p: 3, keyLength: 64, expiresAt: new Date(Date.now() + 4 * 3_600_000).toISOString(), ...over });
function memory(): UnlockStore & { v: StoredVerifier | null; f: number } {
  const m = { v: null as StoredVerifier | null, f: 0 };
  return Object.assign(m, {
    getVerifier: async () => m.v, setVerifier: async (v: StoredVerifier | null) => { m.v = v; },
    getFailures: async () => m.f, setFailures: async (n: number) => { m.f = n; },
  });
}

describe("decision 3c: offline unlock on a ward tablet", () => {
  it("derives exactly Node's scrypt with the server's parameters (N = 2^15, r = 8, p = 3)", async () => {
    const v = issue();
    const node = scryptSync("correct horse battery".normalize("NFKC"), v.salt, 64, { N: 2 ** 15, r: 8, p: 3, maxmem: 256 * 2 ** 15 * 8 + 1024 * 1024 }).toString("hex");
    expect(await deriveVerifier("correct horse battery", v)).toBe(node);
  });
  it("refuses an issue weaker than the server's own parameters", async () => {
    expect(strongEnough(issue())).toBe(true);
    for (const w of [{ logN: 14 }, { r: 4 }, { p: 1 }, { keyLength: 32 }]) {
      const s = memory();
      expect(strongEnough(issue(w))).toBe(false);
      expect(await rememberVerifier(s, "dev", issue(w), "pw")).toBe(false);
      expect(s.v).toBeNull();
    }
  });
  it("unlocks with the right password; a per-device salt makes a different verifier", async () => {
    const s = memory();
    await rememberVerifier(s, "dev", issue(), "meadow lantern");
    expect(s.v!.verifier).not.toContain("meadow");
    expect(await unlockOffline(s, "meadow lantern")).toEqual({ ok: true });
    expect(await deriveVerifier("meadow lantern", issue({ salt: "ffeeddccbbaa99887766554433221100" }))).not.toBe(s.v!.verifier);
  }, 30_000);
  it("after 5 wrong tries: locked until online, the verifier forgotten (even the right password fails); online unlock restarts the count", async () => {
    const s = memory();
    await rememberVerifier(s, "dev", issue(), "meadow lantern");
    const tries = [];
    for (let i = 0; i < MAX_OFFLINE_TRIES; i++) tries.push(await unlockOffline(s, `wrong ${i}`));
    expect(tries.slice(0, 4).map((t) => (t.ok ? "ok" : t.reason === "WRONG" ? t.triesLeft : t.reason))).toEqual([4, 3, 2, 1]);
    expect(tries[4]).toEqual({ ok: false, reason: "LOCKED_UNTIL_ONLINE" });
    expect(s.v).toBeNull();
    expect(await unlockOffline(s, "meadow lantern")).toEqual({ ok: false, reason: "LOCKED_UNTIL_ONLINE" });
    await onlineUnlockSucceeded(s);
    expect(s.f).toBe(0);
  }, 60_000);
  it("only within the facility's offline limit", async () => {
    const s = memory();
    await rememberVerifier(s, "dev", issue({ expiresAt: new Date(Date.now() + 1000).toISOString() }), "meadow lantern");
    expect(await unlockOffline(s, "meadow lantern", Date.now() + 2000)).toEqual({ ok: false, reason: "EXPIRED" });
    expect(s.v).toBeNull();
  }, 30_000);
  it("at sync: forgotten when the server says it's no longer good; kept when good; unchanged when the network fails", async () => {
    const s = memory();
    await rememberVerifier(s, "dev", issue(), "pw");
    expect(await refreshVerifier(s, async () => null)).toBe("UNKNOWN");
    expect(await refreshVerifier(s, async () => true)).toBe("KEPT");
    expect(await refreshVerifier(s, async (d, id) => !(d === "dev" && id === "v1"))).toBe("FORGOTTEN");
    expect(s.v).toBeNull();
    expect(await unlockOffline(s, "pw")).toEqual({ ok: false, reason: "NOT_SET_UP" });
  }, 30_000);
});
