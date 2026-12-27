import { describe, expect, it } from "vitest";
import { rateLimitNow, testClockOffsetMs } from "./clock";

/** The test clock applies only against the local verify database; anywhere else the variable is ignored. */
describe("testClockOffsetMs", () => {
  const verify = "postgresql://aarogya:aarogya@localhost:5432/aarogya_verify";
  it("is zero without the variable", () => expect(testClockOffsetMs({ DATABASE_URL: verify })).toBe(0));
  it("applies against the local verify database", () => expect(testClockOffsetMs({ DATABASE_URL: verify, AAROGYA_TEST_CLOCK_OFFSET_MS: "-3600000" })).toBe(-3_600_000));
  it("applies against the local e2e database (CI's browser journeys)", () =>
    expect(testClockOffsetMs({ DATABASE_URL: "postgresql://aarogya:aarogya@localhost:5432/aarogya_e2e", AAROGYA_TEST_CLOCK_OFFSET_MS: "-3600000" })).toBe(-3_600_000));
  it("is ignored against any other database", () => {
    for (const db of ["postgresql://u:p@localhost:5432/aarogya_dev", "postgresql://u:p@localhost:5432/aarogya", "postgresql://u:p@db.example.supabase.co:5432/aarogya_verify", "postgresql://u:p@db.example.supabase.co:5432/aarogya_e2e", "postgresql://u:p@staging.internal/aarogya", "not a url", undefined]) {
      expect(testClockOffsetMs({ DATABASE_URL: db, AAROGYA_TEST_CLOCK_OFFSET_MS: "3600000" })).toBe(0);
    }
  });
  it("refuses offsets over two days, and garbage", () => {
    expect(testClockOffsetMs({ DATABASE_URL: verify, AAROGYA_TEST_CLOCK_OFFSET_MS: String(3 * 86_400_000) })).toBe(0);
    expect(testClockOffsetMs({ DATABASE_URL: verify, AAROGYA_TEST_CLOCK_OFFSET_MS: "soon" })).toBe(0);
  });
});

/** The limiter's held clock: a production, staging or development limiter must never stop. */
describe("rateLimitNow", () => {
  const verify = "postgresql://aarogya:aarogya@localhost:5432/aarogya_verify";
  const held = Date.now() - 86_400_000;
  const isReal = (n: number) => Math.abs(n - Date.now()) < 5_000;
  it("is real time without the variable", () => expect(isReal(rateLimitNow({ DATABASE_URL: verify }))).toBe(true));
  it("is held on a local test database", () => expect(rateLimitNow({ DATABASE_URL: verify, AAROGYA_TEST_RATE_LIMIT_NOW_MS: String(held) })).toBe(held));
  it("is real time on any other database, whatever the variable says", () => {
    for (const db of ["postgresql://u:p@localhost:5432/aarogya_dev", "postgresql://u:p@localhost:5432/aarogya", "postgresql://u:p@db.example.supabase.co:5432/aarogya_verify", "postgresql://u:p@staging.internal/aarogya", "not a url", undefined]) {
      expect(isReal(rateLimitNow({ DATABASE_URL: db, AAROGYA_TEST_RATE_LIMIT_NOW_MS: String(held) })), String(db)).toBe(true);
    }
  });
  it("refuses an instant over two days away, and garbage", () => {
    for (const v of [String(Date.now() - 3 * 86_400_000), "0", "soon"]) expect(isReal(rateLimitNow({ DATABASE_URL: verify, AAROGYA_TEST_RATE_LIMIT_NOW_MS: v })), v).toBe(true);
  });
});
