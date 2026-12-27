/**
 * The scenario of verify-postgres-route-rate-limits, apart from how a request is sent: the gate sends them over HTTP to
 * the production build, routeLimitScenario.test.ts to the same limiter in process, at chosen points of the clock.
 */
export interface LimitedApp {
  /** GET /api/ai/me from an address, signed out, as the user, or as another user. */
  aiMe(ip: string, as?: "user" | "other"): Promise<{ status: number; retryAfter: string | null }>;
  /** POST the admin sign-in, POST the student registration, from an address. */
  adminSignIn(ip: string): Promise<number>;
  register(ip: string): Promise<number>;
}

export async function routeLimitScenario(app: LimitedApp, block: (n: number) => string, report: (name: string, ok: boolean, detail?: string) => void): Promise<void> {
  // ── L1 ── one address, no session (so only the address counts).
  const statuses: number[] = [];
  for (let i = 0; i < 241; i++) statuses.push((await app.aiMe(block(1))).status);
  const last = await app.aiMe(block(1));
  report("L1: one address over 240 a minute gets 429 with Retry-After", statuses.slice(0, 240).every((s) => s !== 429) && statuses[240] === 429 && !!last.retryAfter,
    `first 429 at request ${statuses.indexOf(429) + 1}`);

  // ── L2 ── one user over many addresses.
  const userStatuses: number[] = [];
  for (let i = 0; i < 61; i++) userStatuses.push((await app.aiMe(block(1000 + i), "user")).status);
  report("L2: one user over 60 a minute, across addresses, gets 429", userStatuses.slice(0, 60).every((s) => s !== 429) && userStatuses[60] === 429, `first 429 at ${userStatuses.indexOf(429) + 1}`);

  // ── L3 ──
  const other = await app.aiMe(block(5000));
  const otherUser = await app.aiMe(block(5001), "other");
  report("L3: another address and another user are unaffected", other.status !== 429 && otherUser.status !== 429, `${other.status} / ${otherUser.status}`);

  // ── L4 ── sign-in and account creation, per address.
  const signIn: number[] = [];
  for (let i = 0; i < 31; i++) signIn.push(await app.adminSignIn(block(9000)));
  const reg: number[] = [];
  for (let i = 0; i < 31; i++) reg.push(await app.register(block(9001)));
  report("L4: one address over 30 sign-in or registration attempts in 15 minutes gets 429", signIn[30] === 429 && !signIn.slice(0, 30).includes(429) && reg[30] === 429 && !reg.slice(0, 30).includes(429),
    `admin sign-in first 429 at ${signIn.indexOf(429) + 1}; register at ${reg.indexOf(429) + 1}`);
}
