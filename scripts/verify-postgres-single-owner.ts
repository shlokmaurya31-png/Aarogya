/**
 * Command centre §16 (docs/PLATFORM_CONSOLE_DESIGN.md): one account, full control: single-owner mode.
 *
 *   S1  a single owner without a passkey: a guarded action is refused (PASSKEY_REQUIRED); nothing is pending
 *   S2  a passkey is added only with a fresh authenticator code; an assertion bound to another action, or a replayed
 *       challenge, is refused and audited
 *   S3  passkey + code: pending, mode SINGLE_OWNER, runs in 1 hour, the owner emailed (no numbers, no acting link)
 *   S4  it doesn't run before the hour; it runs after it, and the owner is emailed again
 *   S5  cancelled before the hour: never runs
 *   S6  a dangerous kind not on the single-owner list runs at once after a fresh code (FLAG_ON_DANGEROUS)
 *   S7  once a second owner exists, the same request is two-person again (no wait, no passkey asked)
 *   S8  every step is audited, each audit row with its PlatformActionRecorded event
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { readFile } from "node:fs/promises";
import { prisma } from "../src/lib/db";
import { registerAllConsumers } from "../src/lib/runner/consumers";
import { hashPassword } from "../src/lib/auth/password";
import { base32Decode, beginTotpEnrolment, confirmTotpEnrolment, hotp, stepAt } from "../src/lib/auth/totp";
import { cancelDangerous, requestDangerous, runDueActions, SINGLE_OWNER_WAIT_MS } from "../src/lib/platform/actions";
import { finishRegistration, registrationOptions, stepUpOptions } from "../src/lib/platform/passkeys";
import { defineFlag } from "../src/lib/platform/console2";
import { switchOn } from "../src/lib/platform/switches";
import { switchOff } from "../src/lib/platform/operations";
import type { ConsoleActor } from "../src/lib/platform/access";
import { EMAIL_OUTBOX_FILE } from "../src/lib/email/send";
import { authenticator } from "./lib/softAuthenticator";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const HOST = "console.localhost";
const RP = { rpId: HOST, origin: `http://${HOST}` };

type Member = ConsoleActor & { secret: Buffer };
async function owner(name: string): Promise<Member> {
  const email = `single-${name}-${tag}@verify.aarogya`;
  const u = await prisma.user.create({ data: { email, passwordHash: await hashPassword("copper lantern river kettle"), role: "AAROGYA_ADMIN", displayName: `Single ${name}` } });
  const m = await prisma.platformMember.create({ data: { userId: u.id, role: "PLATFORM_OWNER" } });
  const b = await beginTotpEnrolment(u.id);
  const secret = base32Decode(b.secret);
  await confirmTotpEnrolment(u.id, hotp(secret, stepAt(Date.now())));
  return { userId: u.id, role: "PLATFORM_OWNER", memberId: m.id, email, displayName: u.displayName, secret };
}
async function code(m: Member) {
  await prisma.user.update({ where: { id: m.userId }, data: { mfaLastStep: null } });
  return hotp(m.secret, stepAt(Date.now()));
}
const refused = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return (e as { code?: string }).code ?? "ERR"; } };
const mails = async (to: string) => (await readFile(EMAIL_OUTBOX_FILE, "utf8").catch(() => "")).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { to: string; subject: string; text?: string }).filter((m) => m.to === to);

async function main() {
  registerAllConsumers();
  process.env.EMAIL_PROVIDER = "outbox";
  process.env.ADMIN_HOST = HOST; // the relying party outside a request
  const since = new Date();
  await prisma.platformSwitch.updateMany({ where: { key: { in: ["REAL_DATA", "PHI_ANTHROPIC", "PHI_VOYAGE"] } }, data: { enabled: false } });
  await prisma.platformMember.updateMany({ where: { removedAt: null }, data: { removedAt: new Date() } }); // one owner, nobody else
  const A = await owner("ownerA");
  const key = authenticator(-7);

  // ── S1 ──
  const noKey = await refused(requestDangerous(A, "REAL_DATA_ON", {}, "Gate: single owner without a passkey", await code(A)));
  const noneWaiting = (await prisma.platformPendingAction.count({ where: { requestedByUserId: A.userId } })) === 0;
  const noKeyOptions = await refused(stepUpOptions(A, "REAL_DATA_ON", {}));
  report("S1: a single owner without a passkey is refused a guarded action, and nothing waits", noKey === "PASSKEY_REQUIRED" && noKeyOptions === "PASSKEY_REQUIRED" && noneWaiting, `request ${noKey}, options ${noKeyOptions}`);

  // ── S2 ──
  const noCodeAdd = await refused(registrationOptions(A, "000000"));
  const o = await registrationOptions(A, await code(A));
  const reg = key.create(Buffer.from(o.publicKey.challenge, "base64url"), RP.origin, RP.rpId);
  const added = await finishRegistration(A, { challengeId: o.challengeId, name: "Gate key", ...reg });
  const reuse = await refused(finishRegistration(A, { challengeId: o.challengeId, name: "again", ...reg }));
  const other = await stepUpOptions(A, "ORG_SUSPEND", { organizationId: "org-x" });
  key.setCounter(1);
  const wrongBinding = { challengeId: other.challengeId, credentialId: key.credentialId.toString("base64url"), ...key.get(Buffer.from(other.publicKey.challenge, "base64url"), RP.origin, RP.rpId) };
  const crossAction = await refused(requestDangerous(A, "REAL_DATA_ON", {}, "Gate: an assertion for another action", await code(A), wrongBinding));
  const refusalsAudited = await prisma.platformAuditLog.count({ where: { actorUserId: A.userId, outcome: "REFUSED", at: { gte: since } } });
  report("S2: a key is added only with a fresh code; an assertion bound to another action, or a reused challenge, is refused and audited",
    noCodeAdd === "REAUTH" && !!added.id && reuse === "PASSKEY_CHALLENGE" && crossAction === "PASSKEY_FAILED" && refusalsAudited >= 1,
    `no code ${noCodeAdd}, reuse ${reuse}, cross-action ${crossAction}, refusals audited ${refusalsAudited}`);

  const assert = async (kind: string, params: Record<string, unknown>, counter: number) => {
    const so = await stepUpOptions(A, kind, params);
    key.setCounter(counter);
    return { challengeId: so.challengeId, credentialId: key.credentialId.toString("base64url"), ...key.get(Buffer.from(so.publicKey.challenge, "base64url"), RP.origin, RP.rpId) };
  };

  // ── S3 ──
  const mailsBefore = (await mails(A.email)).length;
  const r = await requestDangerous(A, "REAL_DATA_ON", {}, "Gate: single owner, passkey and code", await code(A), await assert("REAL_DATA_ON", {}, 2));
  const row = await prisma.platformPendingAction.findUniqueOrThrow({ where: { id: r.id } });
  const inAnHour = !!r.executeAfter && Math.abs(r.executeAfter.getTime() - Date.now() - SINGLE_OWNER_WAIT_MS) < 60_000;
  const requestMail = (await mails(A.email)).slice(mailsBefore).find((m) => /runs in 1 hour/.test(m.subject));
  const mailClean = !!requestMail && !/https?:\/\/\S*(approve|cancel|act)/i.test(requestMail.text ?? "");
  report("S3: passkey + code: pending in single-owner mode, runs in 1 hour, the owner emailed (no acting link)",
    r.mode === "SINGLE_OWNER" && row.mode === "SINGLE_OWNER" && row.status === "PENDING" && inAnHour && !!row.passkeyCredentialId && !!row.ownerNotifiedAt && mailClean,
    `mode ${r.mode}, runs in 1 h ${inAnHour}, email ${!!requestMail}, clean ${mailClean}`);

  // ── S4 ──
  const early = await runDueActions(new Date(Date.now() + 30 * 60_000));
  const offStill = !(await switchOn("REAL_DATA"));
  const later = await runDueActions(new Date(Date.now() + SINGLE_OWNER_WAIT_MS + 60_000));
  const ranRow = await prisma.platformPendingAction.findUniqueOrThrow({ where: { id: r.id } });
  const ranMail = (await mails(A.email)).some((m) => /has run/.test(m.subject) && m.subject.includes("REAL_DATA_ON"));
  report("S4: not before the hour; after it, it runs and the owner is emailed again",
    early === 0 && offStill && later === 1 && (await switchOn("REAL_DATA")) && ranRow.status === "EXECUTED" && !!ranRow.executedNotifiedAt && ranMail,
    `at 30 min ${early}, after 1 h ${later}, status ${ranRow.status}, second email ${ranMail}`);
  await switchOff(A, "REAL_DATA", "Gate: back off");

  // ── S5 ──
  const r2 = await requestDangerous(A, "PHI_VOYAGE_ON", {}, "Gate: single owner, then cancelled", await code(A), await assert("PHI_VOYAGE_ON", {}, 3));
  await cancelDangerous(A, r2.id);
  const after = await runDueActions(new Date(Date.now() + 2 * SINGLE_OWNER_WAIT_MS));
  const cancelled = (await prisma.platformPendingAction.findUniqueOrThrow({ where: { id: r2.id } })).status === "CANCELLED";
  report("S5: cancelled before the hour, it never runs", cancelled && after === 0 && !(await switchOn("PHI_VOYAGE")), `cancelled ${cancelled}, ran ${after}`);

  // ── S6 ──
  const org = await prisma.organization.findFirstOrThrow({ select: { id: true } });
  const flagKey = `gate.single.${tag}`;
  await defineFlag(A, { key: flagKey, description: "Single-owner gate flag", dangerous: true });
  const instant = await requestDangerous(A, "FLAG_ON_DANGEROUS", { flagKey, organizationId: org.id }, "Gate: not on the single-owner list", await code(A));
  const flagOn = (await prisma.facilityFeature.findUnique({ where: { flagKey_organizationId: { flagKey, organizationId: org.id } } }))?.enabled === true;
  const noCodeInstant = await refused(requestDangerous(A, "FLAG_ON_DANGEROUS", { flagKey, organizationId: org.id }, "Gate: not on the list, no code", "000000"));
  report("S6: a dangerous kind not on the single-owner list runs at once after a fresh code (and not without one)",
    instant.mode === "SINGLE_OWNER_INSTANT" && !instant.executeAfter && flagOn && noCodeInstant === "REAUTH", `mode ${instant.mode}, flag on ${flagOn}, without a code ${noCodeInstant}`);

  // ── S7 ──
  const B = await owner("ownerB");
  const two = await requestDangerous(A, "REAL_DATA_ON", {}, "Gate: two owners again", await code(A));
  const twoRow = await prisma.platformPendingAction.findUniqueOrThrow({ where: { id: two.id } });
  const instantNowTwo = await requestDangerous(A, "FLAG_ON_DANGEROUS", { flagKey, organizationId: org.id }, "Gate: two owners, not on the list", await code(A));
  report("S7: with a second owner, the two-person rule is back: no wait, no passkey asked, and the other dangerous kinds wait for approval too",
    two.mode === "TWO_PERSON" && !two.executeAfter && twoRow.status === "PENDING" && instantNowTwo.mode === "TWO_PERSON", `mode ${two.mode}, other kind ${instantNowTwo.mode}`);
  await cancelDangerous(B, two.id); await cancelDangerous(B, instantNowTwo.id);

  // ── S8 ──
  const audit = await prisma.platformAuditLog.findMany({ where: { at: { gte: since }, actorUserId: { in: [A.userId, B.userId] } }, select: { id: true, outcome: true, action: true } });
  const events = await prisma.domainEventOutbox.count({ where: { eventType: "PlatformActionRecorded", aggregateId: { in: audit.map((a) => a.id) } } });
  const outcomes = new Set(audit.map((a) => a.outcome));
  report("S8: every step audited (refused, requested, approved, cancelled, done), each row with its event",
    ["REFUSED", "REQUESTED", "APPROVED", "CANCELLED", "DONE"].every((o) => outcomes.has(o)) && events === audit.length && audit.some((a) => a.action === "passkey.add"),
    `${audit.length} rows, ${events} events, outcomes ${[...outcomes].join(",")}`);

  await prisma.platformMember.updateMany({ where: { userId: { in: [A.userId, B.userId] } }, data: { removedAt: new Date() } });
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
