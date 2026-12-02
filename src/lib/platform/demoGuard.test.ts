import { describe, expect, it } from "vitest";
import { DEMO_EMAIL, demoSeedRefusal, isLocalDatabaseUrl } from "./demoGuard";

const local = "postgresql://u:p@localhost:5432/aarogya";
const remote = "postgresql://u:p@db.example.supabase.co:5432/postgres";

describe("decision 3a: demo data only on a local database", () => {
  it("allows the seed only when both URLs are local", () => {
    expect(demoSeedRefusal({ DATABASE_URL: local, DIRECT_URL: "postgresql://u:p@127.0.0.1:5432/aarogya" })).toBeNull();
    for (const [a, b] of [[remote, local], [local, remote], [remote, remote], [local, undefined], [undefined, local], ["not a url", local]]) {
      expect(demoSeedRefusal({ DATABASE_URL: a, DIRECT_URL: b })).toMatch(/Refusing to seed/);
    }
  });
  it("treats only this machine as local", () => {
    expect(isLocalDatabaseUrl("postgresql://u:p@[::1]:5432/x")).toBe(true);
    expect(isLocalDatabaseUrl("postgresql://u:p@localhost.example.com:5432/x")).toBe(false);
    expect(isLocalDatabaseUrl("postgresql://u:p@10.0.0.5:5432/x")).toBe(false);
  });
  it("recognises the demo domains", () => {
    for (const e of ["admin@demo.aarogya", "admin@amc-demo.aarogya", "X@Demo.Aarogya"]) expect(DEMO_EMAIL.test(e)).toBe(true);
    for (const e of ["a@verify.aarogya", "a@demo.aarogya.in", "demo.aarogya@gmail.com"]) expect(DEMO_EMAIL.test(e)).toBe(false);
  });
});
