/**
 * RAG Phase 8b, decision 2d — a per-facility AI switch. Synthetic patients, mock providers.
 *
 *   A1  the hospital admin turns AI off for their facility (over HTTP): at once, audited, FacilityAiSwitchChanged in
 *       the outbox; a doctor of the facility can't
 *   A2  while off: a request that needs a model is refused (503 FACILITY_AI_OFF, the provider never called), a
 *       knowledge question that needs one too; a Tier 0 answer from the structured record is still given; another
 *       facility is untouched
 *   A3  back on only while the platform-wide switch is on: refused while AI is paused (409); allowed once it isn't,
 *       and model answers work again
 *   A4  a console admin can switch a facility (audited in the console's log, with its event); a console viewer can't
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { registerAllConsumers } from "../src/lib/runner/consumers";
import { dispatchPendingDomainEvents } from "../src/lib/events/dispatcher";
import { registerPatientAccount } from "../src/lib/patient/selfRegistration";
import { askAi, AskError } from "../src/lib/rag/ask";
import { askKnowledge } from "../src/lib/rag/knowledgeAsk";
import { getRecordAnswerProvider, setRecordAnswerProviderForTest, type RecordAnswerProvider } from "../src/lib/ai/record";
import { approveKnowledgeVersion, uploadKnowledge } from "../src/lib/knowledge/service";
import { ingestKnowledgeVersion } from "../src/lib/knowledge/ingest";
import { hashPassword } from "../src/lib/auth/password";
import { base32Decode, beginTotpEnrolment, confirmTotpEnrolment, hotp, stepAt } from "../src/lib/auth/totp";
import { GATE_PASSWORD, staffUser } from "./lib/knowledgeGate";
import { loginAs, startServer } from "./lib/appServer";
import type { AiActor } from "../src/lib/rag/access";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const NOIDA = "fac-amc-noida";
const PUNE = "fac-amc-pune";
const tag = Date.now().toString(36);
const PW = "orbit lantern meadow copper";
let n = 0;
const xff = () => `10.243.${Math.floor(++n / 250)}.${n % 250}`;

async function drain() {
  for (let i = 0; i < 20; i++) if ((await dispatchPendingDomainEvents({ now: new Date(), batchSize: 500, maxDurationMs: 60_000 })).claimed === 0) break;
}
async function doctorWithPatient(facilityId: string, name: string): Promise<{ actor: AiActor; patientId: string; userId: string }> {
  const reg = await registerPatientAccount({ facilityId, fullName: `${name} ${tag}`, email: `fas-pt-${facilityId}-${tag}@verify.aarogya`, passwordHash: "x", sex: "F", dob: new Date("1970-02-02") });
  if (reg.status !== "LINKED_NEW") throw new Error("fixture patient");
  const personId = (await prisma.personAccount.findUniqueOrThrow({ where: { userId: reg.userId } })).personId;
  await prisma.person.update({ where: { id: personId }, data: { dataClassification: "SYNTHETIC" } });
  const patientId = (await prisma.personPatientLink.findFirstOrThrow({ where: { personId, status: "ACTIVE" } })).patientId;
  const dept = await prisma.department.findFirstOrThrow({ where: { facilityId }, select: { id: true } });
  const user = await prisma.user.create({ data: { email: `fas-doc-${facilityId}-${tag}@verify.aarogya`, passwordHash: await hashPassword(GATE_PASSWORD), role: "DOCTOR", displayName: "Facility AI gate doctor" } });
  const staff = await prisma.hospitalStaffProfile.create({ data: { userId: user.id, departmentId: dept.id, displayRole: "Physician" } });
  await prisma.facilityMembership.create({ data: { userId: user.id, facilityId, isAdmin: false } });
  const enc = await prisma.encounter.create({ data: { patientId, facilityId, type: "OPD", status: "IN_CONSULTATION", chiefComplaint: "facility AI gate", attendingStaffId: staff.id } });
  const o = await prisma.labOrder.create({ data: { encounterId: enc.id, patientId, testName: "Hemoglobin", category: "Biochemistry", orderedByStaffId: staff.id } });
  await prisma.labResult.create({ data: { labOrderId: o.id, value: "10.4", unit: "g/dL", abnormalFlag: "HIGH", status: "VERIFIED", resultedAt: new Date("2026-10-01T08:00:00Z") } });
  await prisma.medicationOrder.create({ data: { encounterId: enc.id, patientId, drugName: "Metformin", dose: "500 mg", route: "ORAL", frequency: "BD", orderedByStaffId: staff.id, status: "ACTIVE" } });
  return { actor: { kind: "STAFF", userId: user.id, role: "DOCTOR", facilityId }, patientId, userId: user.id };
}
const code = async (p: Promise<unknown>) => p.then(() => "ANSWERED", (e) => (e instanceof AskError ? e.code : (() => { throw e; })()));

async function main() {
  registerAllConsumers();
  await prisma.platformSwitch.updateMany({ where: { key: { in: ["AI_PAUSED", "MAINTENANCE"] } }, data: { enabled: false } });
  await prisma.facilityAiSwitch.deleteMany({ where: { facilityId: { in: [NOIDA, PUNE] } } });
  setRecordAnswerProviderForTest(null);
  const mock = getRecordAnswerProvider();
  let calls = 0;
  setRecordAnswerProviderForTest({ id: "mock", answerFromRecord: (req, permit) => { calls += 1; return mock.answerFromRecord(req, permit); } } as RecordAnswerProvider);

  const noida = await doctorWithPatient(NOIDA, "Facility AI Noida");
  const pune = await doctorWithPatient(PUNE, "Facility AI Pune");
  const admin = await staffUser(`fas-admin-${tag}@verify.aarogya`, "HOSPITAL_ADMIN", NOIDA);
  const superintendent = await staffUser(`fas-super-${tag}@verify.aarogya`, "MEDICAL_SUPERINTENDENT", NOIDA);
  const k = await uploadKnowledge(admin, { title: `Facility AI SOP ${tag}`, documentType: "SOP", accessClass: "CLINICAL", scope: "FACILITY", fileName: `fas-sop-${tag}.md`, declaredType: "text/markdown", bytes: Buffer.from(`# Wound care ${tag}\n\nChange a soiled wound dressing at once, using sterile technique, and record it.\n`) });
  await ingestKnowledgeVersion(k.versionId);
  await approveKnowledgeVersion(superintendent, k.versionId);
  await drain();

  // Console members: an admin and a viewer, each with an authenticator.
  const consoleUser = async (role: "PLATFORM_ADMIN" | "PLATFORM_VIEWER") => {
    const u = await prisma.user.create({ data: { email: `fas-${role.toLowerCase()}-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role: "AAROGYA_ADMIN", displayName: `Facility AI ${role}` } });
    const b = await beginTotpEnrolment(u.id);
    const secret = base32Decode(b.secret);
    await confirmTotpEnrolment(u.id, hotp(secret, stepAt(Date.now())));
    await prisma.platformMember.create({ data: { userId: u.id, role } });
    return { ...u, secret };
  };
  const cAdmin = await consoleUser("PLATFORM_ADMIN"), cViewer = await consoleUser("PLATFORM_VIEWER");

  const { base, child } = await startServer({ ADMIN_HOST: "127.0.0.1", EMAIL_PROVIDER: "" });
  const app = base.replace("127.0.0.1", "localhost");
  const login = async (host: string, email: string, password: string, secret?: Buffer, userId?: string) => {
    const r = await fetch(`${host}/api/scholar-auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": xff() }, body: JSON.stringify({ email, password }) });
    let cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    if ((await r.json().catch(() => ({}))).mfaRequired && secret && userId) {
      await prisma.user.update({ where: { id: userId }, data: { mfaLastStep: null } });
      const r2 = await fetch(`${host}/api/scholar-auth/mfa`, { method: "POST", headers: { "content-type": "application/json", cookie, "x-forwarded-for": xff() }, body: JSON.stringify({ code: hotp(secret, stepAt(Date.now())) }) });
      cookie = r2.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    }
    return cookie;
  };
  const sw = (cookie: string, enabled: boolean) => fetch(`${app}/api/hospital/ai/facility-switch`, { method: "POST", headers: { "content-type": "application/json", cookie, "x-forwarded-for": xff() }, body: JSON.stringify({ enabled, reason: "Facility AI gate" }) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) as { enabled?: boolean } }));
  try {
    // ── A1 ──
    const t0 = new Date();
    // A hospital admin enrols an authenticator before their first session (security wave 1): loginAs does both.
    const ac = await loginAs(app, admin.email, GATE_PASSWORD);
    const dc = await login(app, `fas-doc-${NOIDA}-${tag}@verify.aarogya`, GATE_PASSWORD);
    const byDoctor = await sw(dc, false);
    const off = await sw(ac, false);
    const ev = await prisma.domainEventOutbox.count({ where: { eventType: "FacilityAiSwitchChanged", facilityId: NOIDA, occurredAt: { gte: t0 } } });
    const audit = await prisma.auditEvent.count({ where: { type: "hospital.ai.facility-switch.changed", userId: admin.userId, createdAt: { gte: t0 } } });
    report("A1: the hospital admin turns AI off for their facility at once (audited, with its event); a doctor can't",
      off.status === 200 && off.body.enabled === false && byDoctor.status === 403 && ev === 1 && audit === 1, `admin ${off.status}, doctor ${byDoctor.status}, events ${ev}, audit ${audit}`);

    // ── A2 ──
    const before = calls;
    const brief = await code(askAi(noida.actor, { mode: "VISIT_BRIEF", patientId: noida.patientId }));
    const knowledge = await code(askKnowledge(noida.actor as Extract<AiActor, { kind: "STAFF" }>, { question: `Soiled wound dressing change ${tag}` }));
    const lookup = await askAi(noida.actor, { mode: "CHART_QA", patientId: noida.patientId, question: "Latest hemoglobin?" });
    const providerUntouched = calls === before;
    const other = await code(askAi(pune.actor, { mode: "VISIT_BRIEF", patientId: pune.patientId }));
    report("A2: while off, model requests are refused (FACILITY_AI_OFF, provider never called), knowledge too; a Tier 0 answer still given; another facility untouched",
      brief === "FACILITY_AI_OFF" && knowledge === "FACILITY_AI_OFF" && providerUntouched && lookup.outcome === "ANSWERED" && lookup.trace?.tier === 0 && other === "ANSWERED",
      `brief ${brief}, knowledge ${knowledge}, provider calls ${calls - before - (other === "ANSWERED" ? 1 : 0)}, lookup ${lookup.outcome} tier ${lookup.trace?.tier}, other facility ${other}`);

    // ── A3 ──
    await prisma.platformSwitch.upsert({ where: { key: "AI_PAUSED" }, create: { key: "AI_PAUSED", enabled: true, updatedByUserId: cAdmin.id }, update: { enabled: true } });
    const whilePaused = await sw(ac, true);
    await prisma.platformSwitch.update({ where: { key: "AI_PAUSED" }, data: { enabled: false } });
    const on = await sw(ac, true);
    const again = await code(askAi(noida.actor, { mode: "VISIT_BRIEF", patientId: noida.patientId }));
    report("A3: back on only while the platform-wide switch is on: refused while paused, allowed after; model answers work again",
      whilePaused.status === 409 && on.status === 200 && on.body.enabled === true && again === "ANSWERED", `while paused ${whilePaused.status}, after ${on.status}, brief ${again}`);

    // ── A4 ── the console (its own host).
    const t1 = new Date();
    const cc = await login(base, cAdmin.email, PW, cAdmin.secret, cAdmin.id);
    const vc = await login(base, cViewer.email, PW, cViewer.secret, cViewer.id);
    const act = (cookie: string, enabled: boolean) => fetch(`${base}/api/console/act`, { method: "POST", headers: { "content-type": "application/json", cookie, "x-forwarded-for": xff() }, body: JSON.stringify({ op: "facility.ai", facilityId: PUNE, enabled, reason: "Facility AI gate, console" }) }).then((r) => r.status);
    const viewer = await act(vc, false);
    const cOff = await act(cc, false);
    const punePaused = await code(askAi(pune.actor, { mode: "VISIT_BRIEF", patientId: pune.patientId }));
    const cOn = await act(cc, true);
    const log = await prisma.platformAuditLog.count({ where: { action: { in: ["facility.ai.off", "facility.ai.on"] }, targetId: PUNE, at: { gte: t1 } } });
    const cev = await prisma.domainEventOutbox.count({ where: { eventType: "FacilityAiSwitchChanged", facilityId: PUNE, occurredAt: { gte: t1 }, payload: { path: ["via"], equals: "CONSOLE" } } });
    report("A4: a console admin switches a facility (the console's audit log, its event); a viewer can't",
      viewer === 403 && cOff === 200 && punePaused === "FACILITY_AI_OFF" && cOn === 200 && log === 2 && cev === 2, `viewer ${viewer}, off ${cOff} (brief ${punePaused}), on ${cOn}, console log ${log}, events ${cev}`);
  } finally { child.kill(); }

  await prisma.facilityAiSwitch.deleteMany({ where: { facilityId: { in: [NOIDA, PUNE] } } });
  await prisma.platformMember.updateMany({ where: { userId: { in: [cAdmin.id, cViewer.id] } }, data: { removedAt: new Date() } });
  setRecordAnswerProviderForTest(null);
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
