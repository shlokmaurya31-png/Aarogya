/**
 * RAG Phase 8b, decision 2a — authenticator secrets under their own key (MFA_ENCRYPTION_KEY_<n>), not AUTH_SECRET.
 *
 *   K1  a new enrolment is sealed with the current key version (stored on the row); a server with a ROTATED
 *       AUTH_SECRET still accepts the account's authenticator code at sign-in
 *   K2  a legacy secret (sealed under the old AUTH_SECRET-derived key, version null) still verifies before the rekey
 *   K3  mfa:rekey --dry-run counts what would move and writes nothing
 *   K4  an interrupted rekey (one batch of one row) resumes: the next run finishes, every row on the new version, none
 *       skipped or lost
 *   K5  after the rekey, a server with ONLY the new key (version 1's removed) and yet another AUTH_SECRET accepts both
 *       accounts' codes, the legacy one included
 *   K6  rekeying back to version 1 works the same way (and leaves the database as later gates expect)
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { base32Decode, beginTotpEnrolment, confirmTotpEnrolment, hotp, stepAt, verifyTotp } from "../src/lib/auth/totp";
import { mfaKeyFor, sealWith } from "../src/lib/auth/mfaKeys";
import { countNotOnVersion, rekeyMfaSecrets } from "../src/lib/auth/mfaRekey";
import { startServer } from "./lib/appServer";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const PW = "compass ember lantern harbour";
let n = 0;
const xff = () => `10.241.${Math.floor(++n / 250)}.${n % 250}`;
const nextStep = () => new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 300));

async function main() {
  const gateAuthSecret = process.env.AUTH_SECRET ?? "gate-auth-secret-for-the-legacy-row-0001";
  process.env.AUTH_SECRET = gateAuthSecret;
  const V2 = randomBytes(32).toString("base64");

  // ── K1 ──
  const a = await prisma.user.create({ data: { email: `rekey-a-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role: "NURSE", displayName: "Rekey A" } });
  const b = await beginTotpEnrolment(a.id);
  const secretA = base32Decode(b.secret);
  await confirmTotpEnrolment(a.id, hotp(secretA, stepAt(Date.now())));
  const rowA = await prisma.user.findUniqueOrThrow({ where: { id: a.id }, select: { mfaTotpKeyVersion: true } });

  // ── K2 ── a legacy row, as a pre-8b enrolment left it.
  const secretB = randomBytes(20);
  const legacy = await prisma.user.create({ data: { email: `rekey-b-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role: "NURSE", displayName: "Rekey B", mfaTotpSecret: sealWith(secretB, mfaKeyFor(null, { AUTH_SECRET: gateAuthSecret })), mfaEnabledAt: new Date() } });
  const legacyOk = await verifyTotp(legacy.id, hotp(secretB, stepAt(Date.now())));

  const signInWithCode = async (base: string, email: string, id: string, secret: Buffer) => {
    const r = await fetch(`${base}/api/scholar-auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": xff() }, body: JSON.stringify({ email, password: PW }) });
    const body = await r.json().catch(() => ({}));
    if (!body.mfaRequired) return `login ${r.status}, no code asked`;
    const cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    await prisma.user.update({ where: { id }, data: { mfaLastStep: null } });
    const r2 = await fetch(`${base}/api/scholar-auth/mfa`, { method: "POST", headers: { "content-type": "application/json", cookie, "x-forwarded-for": xff() }, body: JSON.stringify({ code: hotp(secret, stepAt(Date.now())) }) });
    return r2.ok ? "OK" : `code ${r2.status}`;
  };

  {
    const { base, child } = await startServer({ AUTH_SECRET: "a-rotated-auth-secret-for-k1-000000000000" });
    try {
      const k1 = await signInWithCode(base, a.email, a.id, secretA);
      report("K1: a new enrolment is sealed with the current key version; with AUTH_SECRET rotated the authenticator still works", rowA.mfaTotpKeyVersion === 1 && k1 === "OK", `version ${rowA.mfaTotpKeyVersion}; sign-in after rotation ${k1}`);
    } finally { child.kill(); }
  }
  report("K2: a legacy secret (AUTH_SECRET-derived key, version null) still verifies before the rekey", legacyOk, `${legacyOk}`);

  // ── K3 ──
  const env2 = { ...process.env, MFA_ENCRYPTION_KEY_2: V2 };
  const before = await prisma.user.findMany({ where: { id: { in: [a.id, legacy.id] } }, select: { id: true, mfaTotpSecret: true, mfaTotpKeyVersion: true }, orderBy: { id: "asc" } });
  const dry = await rekeyMfaSecrets({ to: 2, dryRun: true, env: env2 });
  const afterDry = await prisma.user.findMany({ where: { id: { in: [a.id, legacy.id] } }, select: { id: true, mfaTotpSecret: true, mfaTotpKeyVersion: true }, orderBy: { id: "asc" } });
  report("K3: a dry run counts what would move and writes nothing", dry.moved >= 2 && JSON.stringify(before) === JSON.stringify(afterDry) && dry.remaining === dry.scanned, `would move ${dry.moved}; unchanged ${JSON.stringify(before) === JSON.stringify(afterDry)}`);

  // ── K4 ──
  const first = await rekeyMfaSecrets({ to: 2, batchSize: 1, maxBatches: 1, env: env2 });
  const second = await rekeyMfaSecrets({ to: 2, batchSize: 2, env: env2 });
  const versions = await prisma.user.findMany({ where: { id: { in: [a.id, legacy.id] } }, select: { mfaTotpKeyVersion: true } });
  report("K4: an interrupted rekey resumes and finishes: every row on the new version, none skipped",
    first.moved === 1 && first.remaining > 0 && second.remaining === 0 && second.skipped === 0 && first.moved + second.moved === dry.moved && versions.every((v) => v.mfaTotpKeyVersion === 2),
    `first run moved ${first.moved} (remaining ${first.remaining}); resumed run moved ${second.moved}, remaining ${second.remaining}`);

  // ── K5 ──
  {
    await nextStep();
    const { base, child } = await startServer({ AUTH_SECRET: "yet-another-auth-secret-for-k5-0000000000", MFA_ENCRYPTION_KEY_1: "", MFA_ENCRYPTION_KEY_2: V2, MFA_ENCRYPTION_KEY_VERSION: "2" });
    try {
      const k5a = await signInWithCode(base, a.email, a.id, secretA);
      const k5b = await signInWithCode(base, legacy.email, legacy.id, secretB);
      report("K5: with only the new key (version 1's removed) and another AUTH_SECRET, both authenticators work, the legacy one included", k5a === "OK" && k5b === "OK", `A ${k5a}, legacy B ${k5b}`);
    } finally { child.kill(); }
  }

  // ── K6 ──
  const back = await rekeyMfaSecrets({ to: 1, env: env2 });
  await prisma.user.update({ where: { id: a.id }, data: { mfaLastStep: null } });
  const backOk = await verifyTotp(a.id, hotp(secretA, stepAt(Date.now())));
  report("K6: rekeying back to version 1 works the same way", back.remaining === 0 && (await countNotOnVersion(1)) === 0 && backOk, `moved ${back.moved}, remaining ${back.remaining}; verifies ${backOk}`);

  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
