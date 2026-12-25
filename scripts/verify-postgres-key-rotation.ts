/**
 * Security wave 2 — versioned signing keys with a rotation window (sessions, password resets, download links).
 *
 *   K1  a server on key version 1 signs session cookies as version 1, and they work
 *   K2  after rotating to version 2 with version 1 still accepted (window open): the old cookie still works; a new
 *       sign-in is signed as version 2
 *   K3  once the window has passed: the version-1 cookie is refused; version 2 works
 *   K4  password-reset and download-link tokens made under version 1 verify during the window, not after it
 *   K5  keys:rotate:check reports the live sessions' versions, and which versions are no longer accepted
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { startServer } from "./lib/appServer";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const PW = "garnet pylon meadow lantern";
const K1 = randomBytes(36).toString("base64url"), K2 = randomBytes(36).toString("base64url");
const FUTURE = new Date(Date.now() + 86_400_000).toISOString(), PAST = new Date(Date.now() - 60_000).toISOString();
const v1 = { SIGNING_KEY_1: K1, SIGNING_KEY_VERSION: "1", STORAGE_SIGNING_KEY_1: K1, STORAGE_SIGNING_KEY_VERSION: "1" };
const v2 = (until: string) => ({ SIGNING_KEY_1: K1, SIGNING_KEY_2: K2, SIGNING_KEY_VERSION: "2", SIGNING_KEY_PREVIOUS_VERSION: "1", STORAGE_SIGNING_KEY_1: K1, STORAGE_SIGNING_KEY_2: K2, STORAGE_SIGNING_KEY_VERSION: "2", STORAGE_SIGNING_KEY_PREVIOUS_VERSION: "1", SIGNING_KEY_PREVIOUS_UNTIL: until });

async function main() {
  const u = await prisma.user.create({ data: { email: `rotate-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role: "STUDENT", displayName: "Rotation" } });
  const login = async (base: string) => {
    const r = await fetch(`${base}/api/scholar-auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `10.239.0.${Math.floor(Math.random() * 250)}` }, body: JSON.stringify({ email: u.email, password: PW }) });
    return r.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => c.startsWith("aarogya_scholar_session=")) ?? "";
  };
  // A route that needs a live session (401 without one).
  const me = async (base: string, cookie: string) => (await fetch(`${base}/api/account/sessions`, { headers: { cookie } })).status;
  const version = (cookie: string) => (cookie.match(/\.k(\d+)$/)?.[1] ?? "0");

  // ── K1 ──
  let c1 = "", c2 = "";
  { const { base, child } = await startServer({ EMAIL_PROVIDER: "", ...v1 });
    try { c1 = await login(base); report("K1: on key version 1, cookies are signed as version 1 and work", version(c1) === "1" && (await me(base, c1)) === 200, `version ${version(c1)}`); } finally { child.kill(); } }
  // ── K2 ──
  { const { base, child } = await startServer({ EMAIL_PROVIDER: "", ...v2(FUTURE) });
    try { const old = await me(base, c1); c2 = await login(base);
      report("K2: rotated to 2 with 1 still accepted: the version-1 cookie works; a new sign-in is version 2", old === 200 && version(c2) === "2" && (await me(base, c2)) === 200, `old ${old}, new version ${version(c2)}`); } finally { child.kill(); } }
  // ── K3 ──
  { const { base, child } = await startServer({ EMAIL_PROVIDER: "", ...v2(PAST) });
    try { const old = await me(base, c1), cur = await me(base, c2);
      report("K3: after the window, the version-1 cookie is refused; version 2 works", old === 401 && cur === 200, `old ${old}, current ${cur}`); } finally { child.kill(); } }

  // ── K4 ── in this process, under each configuration
  const set = (e: Record<string, string>) => { for (const k of Object.keys(process.env)) if (/^(STORAGE_)?SIGNING_KEY/.test(k)) delete process.env[k]; Object.assign(process.env, e); };
  const { createResetToken, readResetToken } = await import("../src/lib/auth/passwordReset");
  const { createDownloadToken, verifyDownloadToken } = await import("../src/lib/storage/token");
  set(v1);
  const reset = createResetToken({ id: u.id, passwordHash: "h" }), link = createDownloadToken("clinical-documents/gate/key-rotation.pdf", 600).token;
  set(v2(FUTURE));
  const inWindow = !!readResetToken(reset) && verifyDownloadToken(link) === "clinical-documents/gate/key-rotation.pdf";
  set(v2(PAST));
  const after = !readResetToken(reset) && verifyDownloadToken(link) === null;
  report("K4: reset and download tokens made under version 1 verify during the window, and not after it", inWindow && after && /\.k1$/.test(reset) && /\.k1$/.test(link), `in window ${inWindow}, after ${after}`);

  // ── K5 ──
  const { rotationReport } = await import("../src/lib/auth/keyRotation");
  const r = await rotationReport({ ...process.env, ...v2(PAST) } as Record<string, string>);
  report("K5: keys:rotate:check shows live sessions by version and the versions no longer accepted",
    (r.sessionsByVersion["1"] ?? 0) >= 1 && (r.sessionsByVersion["2"] ?? 0) >= 1 && r.orphanedSessionVersions.includes(1) && r.ok,
    JSON.stringify({ byVersion: r.sessionsByVersion, orphaned: r.orphanedSessionVersions }));
  set({});

  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
