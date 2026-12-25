/**
 * Flagship 1a — the shared gate clock. No gate may depend on the real time of
 * day or the real date: a gate that books "the next free slot" or "an hour from
 * now" passes at 10:00 and fails at 23:30, because the services filter past
 * slots and group check-ins and summaries by India day.
 *
 * Two parts:
 *   1. One time zone. Every gate, the apps and workers they start, and the
 *      browser journeys run with TZ=Asia/Kolkata (GATE_TZ). Since Flagship 2a
 *      the services no longer depend on it (each facility's own zone decides
 *      its day, src/lib/time/zone.ts, proved under UTC and Los Angeles by
 *      verify-postgres-time-zones); the pin keeps the gates' own fixture
 *      arithmetic (getHours in reports) in one zone. gateBootstrap applies it
 *      before anything loads.
 *   2. Fixed anchors. A gate reads `gateClock.now()` (frozen when the process
 *      starts) and picks days and times from it that are far from any boundary:
 *      `bookingDay()` is the India day after tomorrow, so every clinic session
 *      on it is wholly in the future whatever the time now; `sameIndiaDay()`
 *      gives a time on today's India day even at 23:50.
 *
 * Every helper is pure given its `now`, so testClock.test.ts proves the
 * properties for every minute of a day.
 */
export const GATE_TZ = "Asia/Kolkata";
const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

/** The India calendar date of an instant (YYYY-MM-DD). */
export function indiaDate(at: Date): string {
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** The instant an India day starts (00:00 IST). */
export function indiaMidnight(day: string): Date {
  return new Date(Date.parse(`${day}T00:00:00Z`) - IST_OFFSET_MS);
}

export interface GateClock {
  /** The frozen "now" of this run (the moment the clock was made). */
  now(): Date;
  /** 00:00 IST of the India day `days` after today's (0 = today). */
  indiaDay(days: number): Date;
  /** hh:mm IST on the India day `days` after today's. */
  at(days: number, hh: number, mm?: number): Date;
  /**
   * The day gates book clinic slots on: 00:00 IST of the day after tomorrow.
   * Its whole day lies at least 24 hours ahead, so no slot on it has passed and
   * the next-slot projection (14 days) still covers it.
   */
  bookingDay(): Date;
  /**
   * A `durationMin`-long time on today's India day, `aheadMin` from now when
   * that still ends today, else `aheadMin` before now (late in the day, an
   * earlier time today). For fixtures that need "a visit today".
   */
  sameIndiaDay(aheadMin: number, durationMin?: number): Date;
}

export function makeGateClock(real: Date = new Date()): GateClock {
  const frozen = new Date(real.getTime());
  const today = indiaDate(frozen);
  const indiaDay = (days: number) => new Date(indiaMidnight(today).getTime() + days * DAY_MS);
  return {
    now: () => new Date(frozen.getTime()),
    indiaDay,
    at: (days, hh, mm = 0) => new Date(indiaDay(days).getTime() + (hh * 60 + mm) * MINUTE_MS),
    bookingDay: () => indiaDay(2),
    sameIndiaDay(aheadMin, durationMin = 15) {
      const ahead = new Date(frozen.getTime() + aheadMin * MINUTE_MS);
      if (indiaDate(new Date(ahead.getTime() + durationMin * MINUTE_MS - 1)) === today) return ahead;
      return new Date(frozen.getTime() - (aheadMin + durationMin) * MINUTE_MS);
    },
  };
}

/** This process's clock. */
export const gateClock = makeGateClock();

// ── The app's clock, frozen to mid-day (RAG Phase 4 housekeeping) ───────────
// The app decides "today's check-ins", "is the check-in window open" and
// "upcoming appointments" from appNow() (src/lib/time/clock.ts). A run that
// opts in shifts that clock so the app always sees 12:00 IST on the India day
// the run started, whatever the real time: a journey started at 23:59 and
// still running at 00:01 sees the same day throughout. verify:all records its
// start once (RUN_START_ENV), so every gate of a run shares that day.
export const TEST_CLOCK_ENV = "AAROGYA_TEST_CLOCK_OFFSET_MS";
export const RUN_START_ENV = "AAROGYA_GATE_RUN_START";
const HOUR_MS = 3_600_000;

/** The offset that puts the real instant `real` at 12:00 IST on the India day of `runStart`. */
export function middayOffsetMs(real: number, runStart: number): number {
  return indiaMidnight(indiaDate(new Date(runStart))).getTime() + 12 * HOUR_MS - real;
}

/**
 * Opt this process (and the apps, workers and browsers it starts, which
 * inherit the environment) into the mid-day app clock. Returns the offset.
 */
export function freezeAppClockAtMidday(env: Record<string, string | undefined> = process.env, real: number = Date.now()): number {
  const start = Number(env[RUN_START_ENV]) || real;
  env[RUN_START_ENV] = String(start);
  const offset = middayOffsetMs(real, start);
  env[TEST_CLOCK_ENV] = String(offset);
  return offset;
}

// ── The rate limiter's clock, held still ────────────────────────────────────
// The limiter counts in fixed windows of the clock (a minute, 15 minutes). A gate that sends "one more than the limit"
// failed when the window turned in the middle of its requests, so its server's limiter is held at one instant.
export const RATE_LIMIT_CLOCK_ENV = "AAROGYA_TEST_RATE_LIMIT_NOW_MS";

/**
 * The environment that holds a server's rate limiter at 59 seconds past this minute, yesterday: an instant no other
 * gate counts in, and one a check can tell from the real clock.
 */
export function frozenRateLimitClock(real: number = Date.now()): { [RATE_LIMIT_CLOCK_ENV]: string } {
  return { [RATE_LIMIT_CLOCK_ENV]: String(Math.floor(real / 60_000) * 60_000 - 24 * HOUR_MS + 59_000) };
}
