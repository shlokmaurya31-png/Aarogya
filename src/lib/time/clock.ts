/**
 * The app's clock for decisions that depend on the time of day or the India
 * day: which check-ins are "today", whether a pre-arrival check-in window is
 * open, which appointments are upcoming. Real time, always — except that a
 * gate or a browser journey may run the app shifted by a fixed offset
 * (AAROGYA_TEST_CLOCK_OFFSET_MS, so a run at 23:59 behaves as at mid-day the
 * same India day; scripts/lib/testClock.ts), and only while the app is
 * connected to the local verify database or the local e2e database. Never in production, staging or
 * development: any other database ignores the variable.
 */
const MAX_OFFSET_MS = 2 * 86_400_000;
const TEST_CLOCK_ENV = "AAROGYA_TEST_CLOCK_OFFSET_MS";
const TEST_DATABASES = ["/aarogya_verify", "/aarogya_e2e"];

const TEST_RATE_LIMIT_ENV = "AAROGYA_TEST_RATE_LIMIT_NOW_MS";

/** Connected to a local test database: the only place a test clock is honoured. */
function onTestDatabase(env: Record<string, string | undefined>): boolean {
  try {
    const url = new URL(env.DATABASE_URL ?? "");
    // The local verify database, or the browser journeys' own (CI's e2e job runs them against aarogya_e2e; without
    // it the clock never applied there and a journey run 22:00-24:00 IST put "two hours ahead" on the next India day).
    return ["localhost", "127.0.0.1", "::1"].includes(url.hostname) && TEST_DATABASES.includes(url.pathname);
  } catch {
    return false;
  }
}

export function testClockOffsetMs(env: Record<string, string | undefined> = process.env): number {
  const raw = env[TEST_CLOCK_ENV];
  if (!raw || !onTestDatabase(env)) return 0;
  const n = Number(raw);
  return Number.isFinite(n) && Math.abs(n) <= MAX_OFFSET_MS ? Math.trunc(n) : 0;
}

export function appNow(): Date {
  return new Date(Date.now() + testClockOffsetMs());
}

/**
 * The rate limiter's clock: real time, always, except that a gate counting requests may hold it at one instant
 * (AAROGYA_TEST_RATE_LIMIT_NOW_MS; scripts/lib/testClock.ts), so a run that crosses a minute counts in one window. The
 * same rule as above: only on the local verify or e2e database, and within two days of now.
 */
export function rateLimitNow(env: Record<string, string | undefined> = process.env): number {
  const real = Date.now(), raw = env[TEST_RATE_LIMIT_ENV];
  if (!raw || !onTestDatabase(env)) return real;
  const n = Number(raw);
  return Number.isFinite(n) && Math.abs(n - real) <= MAX_OFFSET_MS ? Math.trunc(n) : real;
}
