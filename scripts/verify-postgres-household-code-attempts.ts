/**
 * Security wave 1 — household codes allow 5 wrong tries, are stored as an HMAC, and are rate-limited.
 *
 *   H1  a profile claim: 5 wrong codes void it; the right code is then refused; the claim stays open; the member's
 *       verified phone is told
 *   H2  the stored code is an HMAC, not a bare sha-256 of the code
 *   H3  POST /api/claim from one address: the 11th try in 15 minutes is refused (429) before the code is looked at
 *   H4  an adult's own consent code (confirm-code): 5 wrong tries void it; the right code is then refused
 *   H5  adding a child (children/confirm): 5 wrong tries void the code; the right code is then refused
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
process.env.EMAIL_PROVIDER = "outbox";
process.env.SMS_PROVIDER = "outbox";
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { prisma } from "../src/lib/db";
import { completeClaim, startClaimOwnContact } from "../src/lib/household/comingOfAge";
import { addDependentAdult, confirmAddMinor, hashCode, startAddMinor } from "../src/lib/household/households";
import { confirmOwnCode, sendOwnCode } from "../src/lib/household/dependentConsent";
import { SMS_OUTBOX_FILE } from "../src/lib/messaging/sms";
import { child, lastSmsCode, manager } from "./lib/householdFixture";
import { refused, reporter, tag } from "./lib/shareFixture";
import { startServer } from "./lib/appServer";

const { report, done } = reporter();
const smsTo = (phone: string) => (existsSync(SMS_OUTBOX_FILE) ? readFileSync(SMS_OUTBOX_FILE, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { to: string; text: string }).filter((m) => m.to === phone) : []);
const wrong = async (n: number, f: () => Promise<unknown>) => { let r = 0; for (let i = 0; i < n; i++) if (await refused(f())) r += 1; return r; };

async function main() {
  const M = await manager();

  // ── H1, H2 ──
  const teen = await child(M, 17, `Codes teen ${tag}`);
  const teenPhone = `+9196${String(Date.now()).slice(-8)}`;
  await prisma.personContact.create({ data: { personId: teen.childPersonId, kind: "PHONE", value: teenPhone, verifiedAt: new Date() } });
  const claim = await startClaimOwnContact(M.userId, M.householdId, teen.childPersonId);
  const code = lastSmsCode(teenPhone);
  const acct = (i: number) => ({ email: `codes-${i}-${tag}@verify.aarogya`, password: "a-long-claim-password-1" });
  const bad = code === "000000" ? "111111" : "000000";
  const w = await wrong(5, () => completeClaim(claim.claimId, bad, acct(0)));
  const rightAfter = await refused(completeClaim(claim.claimId, code, acct(1)));
  const row = await prisma.memberClaim.findUniqueOrThrow({ where: { id: claim.claimId } });
  const alerted = smsTo(teenPhone).some((m) => /5/.test(m.text) && !/\d{6}/.test(m.text));
  report("H1: 5 wrong claim codes void it: the right code is then refused, the claim stays open, the member's phone is told",
    w === 5 && rightAfter && row.status === "OPEN" && (row as { failedAttempts?: number }).failedAttempts === 5 && alerted, `wrong refused ${w}, right refused ${rightAfter}, status ${row.status}, alert ${alerted}`);
  report("H2: the stored code is an HMAC, not a bare sha-256", row.codeHash !== createHash("sha256").update(code).digest("hex") && row.codeHash === hashCode(code));

  // ── H3 ──
  const { base, child: server } = await startServer({ EMAIL_PROVIDER: "" });
  try {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await fetch(`${base}/api/claim`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.250.0.9" }, body: JSON.stringify({ claimId: `nope-${tag}-${i}`, code: "123456", email: "x@verify.aarogya", password: "x" }) })).status);
    report("H3: the 11th claim try from one address in 15 minutes is refused (429)", statuses.slice(0, 10).every((s) => s !== 429) && statuses[10] === 429, statuses.join(","));
  } finally { server.kill(); }

  // ── H4 ──
  const depPhone = `+9197${String(Date.now()).slice(-8)}`;
  const dep = await addDependentAdult(M.userId, M.householdId, { displayName: `Codes dep ${tag}`, relationship: "SIBLING", phone: depPhone });
  await prisma.personContact.updateMany({ where: { personId: dep.adultPersonId, value: depPhone }, data: { verifiedAt: new Date() } });
  const own = await sendOwnCode(M.userId, M.householdId, dep.adultPersonId);
  const storedPhone = (await prisma.personContact.findFirstOrThrow({ where: { personId: dep.adultPersonId } })).value;
  const ownCode = lastSmsCode(storedPhone);
  const ownBad = ownCode === "000000" ? "111111" : "000000";
  const w4 = await wrong(5, () => confirmOwnCode(M.userId, own.consentId, ownBad));
  const r4 = await refused(confirmOwnCode(M.userId, own.consentId, ownCode));
  report("H4: an adult's own consent code: 5 wrong tries void it; the right code is then refused", w4 === 5 && r4, `wrong ${w4}, right refused ${r4}`);

  // ── H5 ──
  const dob = new Date(Date.now() - 6 * 365 * 86_400_000).toISOString().slice(0, 10);
  const s = await startAddMinor(M.userId, M.householdId, { displayName: `Codes kid ${tag}`, dateOfBirth: dob, relationship: "MOTHER", declaration: true });
  const kidCode = lastSmsCode(M.phone);
  const kidBad = kidCode === "000000" ? "111111" : "000000";
  const w5 = await wrong(5, () => confirmAddMinor(M.userId, s.consentId, kidBad));
  const r5 = await refused(confirmAddMinor(M.userId, s.consentId, kidCode));
  report("H5: adding a child: 5 wrong tries void the code; the right code is then refused", w5 === 5 && r5, `wrong ${w5}, right refused ${r5}`);

  await done();
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
