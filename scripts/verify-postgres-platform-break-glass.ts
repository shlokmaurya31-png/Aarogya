/**
 * Security wave 1 — platform break-glass: one patient, a reason, time-boxed, a second person; every step audited, every
 * read visible to the hospital admin and the patient.
 *
 *   G1  an owner's request (with a reason) waits for a second owner or admin; a short reason is refused
 *   G2  the requester can't approve their own request, nor read before approval
 *   G3  an admin approves: the requester reads the chart (console host); the read is in the record-access log
 *       (PLATFORM_BREAK_GLASS), in the patient's own access log (break-glass), and in the hospital admin's report
 *   G4  another team member can't use the grant; once it expires, the requester can't either
 *   G5  every step (request, approve, read) is in the platform audit log
 *   G6  a single owner with a passkey enrolled must also give it, bound to this patient and duration (code + 1-hour wait)
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { base32Decode, beginTotpEnrolment, confirmTotpEnrolment, hotp, stepAt } from "../src/lib/auth/totp";
import { registerPatientAccount } from "../src/lib/patient/selfRegistration";
import { loginAs, startServer } from "./lib/appServer";
import { staff, tag } from "./lib/shareFixture";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const PUNE = "fac-amc-pune";
const PW = "copper meadow signal lantern";

async function member(name: string, role: "PLATFORM_OWNER" | "PLATFORM_ADMIN") {
  const u = await prisma.user.create({ data: { email: `bg-${name}-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role: "AAROGYA_ADMIN", displayName: `Break-glass ${name}` } });
  const b = await beginTotpEnrolment(u.id);
  await confirmTotpEnrolment(u.id, hotp(base32Decode(b.secret), stepAt(Date.now())));
  await prisma.user.update({ where: { id: u.id }, data: { mfaLastStep: null } });
  await prisma.platformMember.create({ data: { userId: u.id, role } });
  return u;
}

async function main() {
  const owner = await member("owner", "PLATFORM_OWNER");
  const second = await member("admin", "PLATFORM_ADMIN");
  const third = await member("other", "PLATFORM_ADMIN");
  const pEmail = `bg-patient-${tag}@verify.aarogya`;
  const reg = await registerPatientAccount({ facilityId: PUNE, fullName: `Break Glass ${tag}`, email: pEmail, passwordHash: await hashPassword(PW), sex: "M", dob: new Date("1979-07-07") });
  if (reg.status !== "LINKED_NEW") throw new Error(`registration ${reg.status}`);
  const patientId = reg.patientId!;
  const hAdmin = await staff(PUNE, "HOSPITAL_ADMIN");
  await prisma.user.update({ where: { id: hAdmin.userId }, data: { passwordHash: await hashPassword(PW) } });
  const hAdminEmail = (await prisma.user.findUniqueOrThrow({ where: { id: hAdmin.userId } })).email;
  const t0 = new Date();

  const { base, child } = await startServer({ ADMIN_HOST: "127.0.0.1", EMAIL_PROVIDER: "" });
  const app = base.replace("127.0.0.1", "localhost");
  try {
    const oc = await loginAs(base, owner.email, PW), sc = await loginAs(base, second.email, PW), tc = await loginAs(base, third.email, PW);
    const act = (cookie: string, body: Record<string, unknown>) => fetch(`${base}/api/console/act`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body) });
    const chart = (cookie: string, id: string) => fetch(`${base}/api/console/break-glass/${id}/chart`, { headers: { cookie } });

    // ── G1 ──
    const short = await act(oc, { op: "breakglass.request", patientId, reason: "too short" });
    const req = await act(oc, { op: "breakglass.request", patientId, reason: "Gate: a support case the hospital can't resolve without seeing the chart" });
    const g = (await req.json().catch(() => ({}))) as { id?: string; status?: string; mode?: string };
    report("G1: an owner's request waits for a second person; a short reason is refused", short.status === 400 && req.ok && g.status === "AWAITING_APPROVAL" && g.mode === "TWO_PERSON", `short ${short.status}; request ${req.status} ${g.status}`);

    // ── G2 ──
    const selfApprove = await act(oc, { op: "breakglass.approve", id: g.id });
    const early = await chart(oc, g.id!);
    report("G2: the requester can't approve it, nor read before approval", selfApprove.status === 403 && early.status === 403, `self-approve ${selfApprove.status}, early read ${early.status}`);

    // ── G3 ──
    const approved = await act(sc, { op: "breakglass.approve", id: g.id });
    const read = await chart(oc, g.id!);
    const body = await read.text();
    const logged = await prisma.recordAccessLog.count({ where: { patientId, purpose: "PLATFORM_BREAK_GLASS", actorUserId: owner.id, breakGlassId: g.id } });
    const pCookie = await loginAs(app, pEmail, PW);
    const plog = JSON.stringify(await (await fetch(`${app}/api/patient/person/access-log`, { headers: { cookie: pCookie } })).json().catch(() => ({})));
    const hCookie = await loginAs(app, hAdminEmail, PW);
    const hrep = (await (await fetch(`${app}/api/hospital/security/record-access?patientId=${patientId}`, { headers: { cookie: hCookie } })).json().catch(() => ({}))) as { reads?: { purpose: string }[]; platformBreakGlass?: { id: string }[] };
    report("G3: approved by a second person, the chart reads; the read is logged and visible to the patient and the hospital admin",
      approved.ok && read.ok && body.includes(patientId) && logged === 1 && /break-glass|emergency|BREAK_GLASS/i.test(plog) && (hrep.reads ?? []).some((r) => r.purpose === "PLATFORM_BREAK_GLASS") && (hrep.platformBreakGlass ?? []).some((b) => b.id === g.id),
      `approve ${approved.status}, read ${read.status}, logged ${logged}, patient log ${/break/i.test(plog)}, hospital ${(hrep.reads ?? []).length}`);

    // ── G4 ──
    const otherRead = await chart(tc, g.id!);
    await prisma.platformBreakGlass.update({ where: { id: g.id! }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const expired = await chart(oc, g.id!);
    report("G4: another team member can't use the grant; once expired, nobody can", otherRead.status === 403 && expired.status === 403, `other ${otherRead.status}, expired ${expired.status}`);
  } finally { child.kill(); }

  // ── G5 ──
  const actions = (await prisma.platformAuditLog.findMany({ where: { targetType: "PlatformBreakGlass", at: { gte: t0 } }, select: { action: true } })).map((a) => a.action);
  report("G5: request, approval and read are each in the platform audit log", ["breakGlass.request", "breakGlass.approve", "breakGlass.read"].every((a) => actions.includes(a)), actions.join(","));

  // ── G6 ── a single owner with a passkey enrolled: the passkey step is required, bound to this patient and duration
  {
    const { requestBreakGlass, breakGlassStepUp, SINGLE_OWNER_WAIT_MS } = await import("../src/lib/platform/breakGlass");
    const { registrationOptions, finishRegistration, stepUpOptions } = await import("../src/lib/platform/passkeys");
    const { authenticator } = await import("./lib/softAuthenticator");
    process.env.ADMIN_HOST = "console.localhost";
    const RP = { rpId: "console.localhost", origin: "http://console.localhost" };
    const live = await prisma.platformMember.findMany({ where: { removedAt: null }, select: { id: true } });
    await prisma.platformMember.updateMany({ where: { id: { in: live.map((m) => m.id) } }, data: { removedAt: new Date() } }); // one owner, nobody else
    const solo = await prisma.user.create({ data: { email: `bg-solo-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role: "AAROGYA_ADMIN", displayName: "Break-glass solo" } });
    const secret = base32Decode((await beginTotpEnrolment(solo.id)).secret);
    await confirmTotpEnrolment(solo.id, hotp(secret, stepAt(Date.now())));
    const soloMember = await prisma.platformMember.create({ data: { userId: solo.id, role: "PLATFORM_OWNER" } });
    const actor = { userId: solo.id, role: "PLATFORM_OWNER" as const, memberId: soloMember.id, email: solo.email, displayName: solo.displayName };
    const code = async () => { await prisma.user.update({ where: { id: solo.id }, data: { mfaLastStep: null } }); return hotp(secret, stepAt(Date.now())); };
    const refused = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return (e as { code?: string }).code ?? "ERR"; } };
    const key = authenticator(-7);
    const o = await registrationOptions(actor, await code());
    await finishRegistration(actor, { challengeId: o.challengeId, name: "Gate key", ...key.create(Buffer.from(o.publicKey.challenge, "base64url"), RP.origin, RP.rpId) });
    const assertion = async (body: { patientId: string; durationMinutes: number }, counter: number) => {
      const su = breakGlassStepUp(body); const so = await stepUpOptions(actor, su.kind, su.params); key.setCounter(counter);
      return { challengeId: so.challengeId, credentialId: key.credentialId.toString("base64url"), ...key.get(Buffer.from(so.publicKey.challenge, "base64url"), RP.origin, RP.rpId) };
    };
    const reason = "Gate: a safety emergency needs this one chart now";
    const noKey = await refused(requestBreakGlass(actor, { patientId, reason, code: await code(), durationMinutes: 30 }));
    const otherDuration = await refused(requestBreakGlass(actor, { patientId, reason, code: await code(), durationMinutes: 30, passkey: await assertion({ patientId, durationMinutes: 240 }, 1) }));
    const ok = await requestBreakGlass(actor, { patientId, reason, code: await code(), durationMinutes: 30, passkey: await assertion({ patientId, durationMinutes: 30 }, 2) });
    const row = await prisma.platformBreakGlass.findUniqueOrThrow({ where: { id: (ok as { id: string }).id } });
    const inAnHour = !!row.activatesAt && Math.abs(row.activatesAt.getTime() - Date.now() - SINGLE_OWNER_WAIT_MS) < 60_000;
    report("G6: a single owner with a passkey: refused without it, refused with one bound to another duration; with it and a code, opens in 1 hour",
      noKey === "PASSKEY_REQUIRED" && otherDuration === "PASSKEY_FAILED" && row.mode === "SINGLE_OWNER" && inAnHour,
      `no passkey ${noKey}, other binding ${otherDuration}, mode ${row.mode}, opens in 1 h ${inAnHour}`);
    await prisma.platformMember.updateMany({ where: { userId: solo.id }, data: { removedAt: new Date() } });
  }

  for (const u of [owner, second, third]) await prisma.platformMember.updateMany({ where: { userId: u.id }, data: { removedAt: new Date() } });
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
