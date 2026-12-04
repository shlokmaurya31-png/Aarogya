/**
 * Shared by the HTTP gates (tenancy sweep, one-patient): build the app, start
 * `next start` on a free port against the caller's DATABASE_URL, and log in.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { localTestKeys } from "../../src/lib/auth/mfaKeys";

const ROOT = path.resolve(__dirname, "..", "..");
const NEXT = path.join(ROOT, "node_modules", ".bin", "next");

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, () => {
      const { port } = srv.address() as net.AddressInfo;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

/**
 * Builds (unless --no-build, or `opts.build` is false, and a build exists) and
 * starts the app. `env` is added to the server's environment (e.g.
 * SMS_PROVIDER=outbox, or TZ for the time-zone gate).
 */
/**
 * RAG Phase 8a: under verify:all and verify:isolated the app is built once per run (PREBUILT_ENV set by the runner), and
 * every gate's server starts from that build: it never rebuilds (a missing build is an error, not a rebuild).
 */
export const PREBUILT_ENV = "AAROGYA_GATES_PREBUILT";

export async function startServer(env: Record<string, string> = {}, opts: { build?: boolean } = {}): Promise<{ base: string; child: ChildProcess; serverLog: () => string }> {
  const prebuilt = process.env[PREBUILT_ENV] === "1";
  if (prebuilt && !existsSync(path.join(ROOT, ".next", "BUILD_ID"))) throw new Error("The run's build is missing (.next/BUILD_ID): verify:all builds once at its start; a gate never rebuilds.");
  const build = !prebuilt && (opts.build ?? !process.argv.includes("--no-build"));
  if (!prebuilt && (build || !existsSync(path.join(ROOT, ".next", "BUILD_ID")))) {
    console.log("Building the app (next build)…");
    const b = spawnSync(NEXT, ["build"], { cwd: ROOT, env: process.env, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
    if (b.status !== 0) throw new Error(`next build failed:\n${(b.stdout + b.stderr).slice(-3000)}`);
  }
  const port = await freePort();
  // RAG Phase 8b: a local production-mode server opens authenticator secrets sealed by local processes (mfaKeys.ts).
  const child = spawn(NEXT, ["start", "-p", String(port)], { cwd: ROOT, env: { ...process.env, ...localTestKeys(), TRUSTED_PROXY_HOPS: "1", ...env, NODE_ENV: "production" }, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout!.on("data", (d) => (log += d));
  child.stderr!.on("data", (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) throw new Error(`next start exited early:\n${log.slice(-2000)}`);
    try {
      await fetch(base + "/api/hospital/patients");
      return { base, child, serverLog: () => log };
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  child.kill("SIGTERM");
  throw new Error(`next start did not become ready:\n${log.slice(-2000)}`);
}

let loginCount = 0;
// Each process its own address range: with a shared limiter store, a later gate (or a rerun) reusing 10.77.0.x would
// inherit the earlier logins' per-IP counts.
const ADDRESS_BLOCK = 20 + Math.floor(Math.random() * 200);
/** Logs in and returns the session cookie. A distinct client address per login keeps the per-IP limit out of the way. */
export async function loginAs(base: string, email: string, password: string): Promise<string> {
  const post = async (p: string, body: unknown, cookie = "") => {
    loginCount++;
    return fetch(base + p, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": `10.${ADDRESS_BLOCK}.${Math.floor(loginCount / 250)}.${loginCount % 250}`, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    });
  };
  let res = await post("/api/scholar-auth/login", { email, password });
  // Security wave 1: administrators enrol an authenticator before their first session. A test account that hasn't is
  // enrolled here (local test database only), then signs in with the current code like any enrolled account.
  if (res.status === 403 && ((await res.clone().json().catch(() => ({}))) as { code?: string }).code === "MFA_ENROLMENT_REQUIRED") {
    await enrolTestAuthenticator(email);
    res = await post("/api/scholar-auth/login", { email, password });
  }
  let cookies = res.headers.getSetCookie().map((c) => c.split(";")[0]);
  const body = (await res.clone().json().catch(() => ({}))) as { mfaRequired?: boolean };
  if (res.status === 200 && body.mfaRequired) {
    const m = await post("/api/scholar-auth/mfa", { code: await currentTestCode(email) }, cookies.join("; "));
    if (m.status !== 200) throw new Error(`login as ${email} failed at the code: HTTP ${m.status} ${await m.text()}`);
    cookies = m.headers.getSetCookie().map((c) => c.split(";")[0]);
  }
  if (res.status !== 200 || cookies.length === 0) throw new Error(`login as ${email} failed: HTTP ${res.status} ${await res.text()}`);
  return cookies.join("; ");
}

/** Enrols an authenticator for a test account (local test databases only), as the account's owner would. */
export async function enrolTestAuthenticator(email: string): Promise<void> {
  const { prisma } = await import("../../src/lib/db");
  const { base32Decode, beginTotpEnrolment, confirmTotpEnrolment, hotp, stepAt } = await import("../../src/lib/auth/totp");
  const u = await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true, mfaEnabledAt: true } });
  if (u.mfaEnabledAt) return;
  const b = await beginTotpEnrolment(u.id);
  await confirmTotpEnrolment(u.id, hotp(base32Decode(b.secret), stepAt(Date.now())));
  await prisma.user.update({ where: { id: u.id }, data: { mfaLastStep: null } });
}

/** The current authenticator code of an enrolled test account (its secret opened with the local key). */
export async function currentTestCode(email: string): Promise<string> {
  const { prisma } = await import("../../src/lib/db");
  const { hotp, stepAt } = await import("../../src/lib/auth/totp");
  const { openMfaSecret } = await import("../../src/lib/auth/mfaKeys");
  const { fieldAad } = await import("../../src/lib/crypto/field");
  const u = await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true, mfaTotpSecret: true, mfaTotpKeyVersion: true } });
  if (!u.mfaTotpSecret) throw new Error(`${email} has no authenticator`);
  await prisma.user.update({ where: { id: u.id }, data: { mfaLastStep: null } });
  return hotp(openMfaSecret(u.mfaTotpSecret, u.mfaTotpKeyVersion, process.env, fieldAad("User", "mfaTotp", u.id)), stepAt(Date.now()));
}
