/**
 * Platform console (docs/PLATFORM_CONSOLE_DESIGN.md) — its hard rules, over HTTP on the production build with
 * ADMIN_HOST=127.0.0.1 (so http://localhost is "another host"), and in-process for the action engine.
 *
 *   C1  host: the console (pages and API) is 404 on any other host; the console host serves nothing else; every console
 *       response is noindex with the console's own CSP (no third-party origin)
 *   C2  who: a member without an authenticator (no session at all: administrators enrol first), an AAROGYA_ADMIN who
 *       isn't a member and a hospital admin are refused;
 *       the database refuses a console role on a non-platform account; a member signs in with password then code
 *   C3  a viewer changes nothing: every action is 403
 *   C4  the platform audit log is append-only, even to SQL: update, delete and truncate are refused
 *   C5  two people, for every dangerous kind (13): the requester can't approve; support and viewer can't request;
 *       a second owner or admin approves and the change happens; a fresh authenticator code each time
 *   C6  one owner, nobody else, no passkey: a guarded action is refused and nothing waits (command centre §16.2; the
 *       passkey, code and 1-hour path is verify-postgres-single-owner)
 *   C7  the AI kill switch bites on the next request on every AI path (record, knowledge, operations, assistant, HTTP)
 *       and resuming (two-person) brings it back
 *   C8  canary crawl: synthetic clinical canaries (a patient's name, diagnosis, allergy, phone) and a secret's value
 *       never appear in any console page or API response; a support lookup shows the masked phone only. Console 3: the
 *       canary also has a session and an AI question (cohorts, budgets, provider health), and the crawl includes the
 *       Console 3 screens under their new filters (growth, network, AI, a hospital's page, the overview)
 *   C9  5 failed console sign-ins lock the account for 30 minutes; its open console session is refused (423)
 *   C10 every console action is one audit row and one PlatformActionRecorded event
 *   C11 the first owner only by the one-time CLI (a weak password refused, a second run refused, no web route)
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { createHash, randomUUID } from "node:crypto";
import { prisma } from "../src/lib/db";
import { rollupDay } from "../src/lib/platform/metrics/rollup";
import { labCatalogue } from "../src/lib/lab/setup";
import { orderLabTests, acceptRequisition } from "../src/lib/lab/orders";
import { accessionView, enterLabResults, markCollected, receiveSamples, releaseAccession } from "../src/lib/lab/results";
import { labCtx, labStaff, labWithPathologist } from "./lib/labFixture";
import { registerWalkIn } from "../src/lib/clinic/queue";
import { saveVisit, startVisit } from "../src/lib/clinic/visit";
import { signPrescription } from "../src/lib/clinic/prescriptions";
import { clinicCtx, clinicStaff, clinicWithDoctor, platformVerifier } from "./lib/clinicFixture";
import { registerAllConsumers } from "../src/lib/runner/consumers";
import { hashPassword } from "../src/lib/auth/password";
import { base32Decode, beginTotpEnrolment, confirmTotpEnrolment, hotp, stepAt } from "../src/lib/auth/totp";
import { approveDangerous, requestDangerous, runDueActions, DANGEROUS_KINDS, type DangerousKind } from "../src/lib/platform/actions";
import { pauseAi, switchOff } from "../src/lib/platform/operations";
import { switchOn } from "../src/lib/platform/switches";
import type { ConsoleActor } from "../src/lib/platform/access";
import { recordLanguageEvaluation, aiLanguageEnabled, setLanguageSwitch } from "../src/lib/ai/languages";
import { activeSignOff } from "../src/lib/hospital/offline/switch";
import { requestTimeZoneChange } from "../src/lib/hospital/facilityTimeZoneChange";
import { registerPatientAccount } from "../src/lib/patient/selfRegistration";
import { askAi } from "../src/lib/rag/ask";
import { askKnowledge } from "../src/lib/rag/knowledgeAsk";
import { askOps } from "../src/lib/rag/opsAsk";
import { chatGeneral } from "../src/lib/rag/assistant";
import { EMAIL_OUTBOX_FILE } from "../src/lib/email/send";
import { readFile } from "node:fs/promises";
import { loginAs, startServer } from "./lib/appServer";
import { ALL_SCREENS } from "../src/lib/platform/nav";
import { EXPORTABLE } from "../src/lib/platform/metrics/screens";
import { TEMPLATES } from "../src/lib/platform/reports/templates";
import { pdfText } from "./lib/pdfText";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const PW = "copper lantern river kettle";
const PUNE = "fac-amc-pune";
const CANARY = { name: `Zephyrine Quillwort ${tag}`, diagnosis: `CANARYDIAG${tag}`, allergy: `CANARYALLERGY${tag}`, phone: `98${String(Date.now()).slice(-8)}`, secret: `CANARYSECRET${tag}`,
  /** An Aadhaar-shaped number inside clinical text (12 digits, synthetic), and the record's own identifiers. */
  aadhaar: `${String(Date.now()).slice(-12).padStart(12, "7")}`, email: `console-canary-${tag}@verify.aarogya` };

type Member = ConsoleActor & { secret: Buffer };
async function platformAccount(name: string, role?: "PLATFORM_OWNER" | "PLATFORM_ADMIN" | "PLATFORM_SUPPORT" | "PLATFORM_VIEWER", mfa = true): Promise<Member> {
  const email = `console-${name}-${tag}@verify.aarogya`.toLowerCase(); // sign-in lowercases the address
  const u = await prisma.user.create({ data: { email, passwordHash: await hashPassword(PW), role: "AAROGYA_ADMIN", displayName: `Console ${name}` } });
  let m = { id: "" };
  if (role) m = await prisma.platformMember.create({ data: { userId: u.id, role } });
  let secret: Buffer = Buffer.alloc(0);
  if (mfa) {
    const b = await beginTotpEnrolment(u.id);
    secret = base32Decode(b.secret);
    await confirmTotpEnrolment(u.id, hotp(secret, stepAt(Date.now())));
  }
  return { userId: u.id, role: role ?? "PLATFORM_VIEWER", memberId: m.id, email, displayName: u.displayName, secret };
}
/** A fresh code (the gate clears the last-used step first: replay refusal itself is verify-postgres-auth-asvs A5). */
async function code(m: Member) {
  await prisma.user.update({ where: { id: m.userId }, data: { mfaLastStep: null } });
  return hotp(m.secret, stepAt(Date.now()));
}
const refused = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return (e as { code?: string; status?: number }).code ?? String((e as { status?: number }).status ?? "ERR"); } };

async function main() {
  registerAllConsumers();
  process.env.EMAIL_PROVIDER = "outbox";

  // Known starting switches: earlier gates in the same database turn the console's real-data key on in their setup
  // (and AI could be paused): C6 needs it off to show the 24-hour wait changes it.
  await prisma.platformSwitch.updateMany({ where: { key: { in: ["REAL_DATA", "PHI_ANTHROPIC", "PHI_VOYAGE", "AI_PAUSED", "MAINTENANCE"] } }, data: { enabled: false } });
  // ── C6 first: one owner, nobody else who could approve. ──
  await prisma.platformMember.updateMany({ where: { removedAt: null }, data: { removedAt: new Date() } }); // no stray members from earlier runs
  const A = await platformAccount("ownerA", "PLATFORM_OWNER");
  // Command centre §16.2 replaced the 24-hour wait: a single owner's guarded action needs a passkey, a fresh code and
  // 1 hour (the full path is verify-postgres-single-owner). Here: without a passkey it is refused and nothing waits,
  // nobody is emailed, and the switch stays off even after the old 24 hours.
  const mailsBefore = (await readFile(EMAIL_OUTBOX_FILE, "utf8").catch(() => "")).trim().split("\n").filter(Boolean).length;
  const r1 = await refused(requestDangerous(A, "REAL_DATA_ON", {}, "Gate: one owner, no passkey", await code(A)));
  const waiting = await prisma.platformPendingAction.count({ where: { requestedByUserId: A.userId, status: "PENDING" } });
  const mailsAfter = (await readFile(EMAIL_OUTBOX_FILE, "utf8").catch(() => "")).trim().split("\n").filter(Boolean).length;
  const later = await runDueActions(new Date(Date.now() + 25 * 3600_000));
  report("C6: one owner, no passkey: the guarded action is refused; nothing waits, nobody is emailed, nothing runs later",
    r1 === "PASSKEY_REQUIRED" && waiting === 0 && mailsAfter === mailsBefore && later === 0 && !(await switchOn("REAL_DATA")),
    `request ${r1}, waiting ${waiting}, emails ${mailsAfter - mailsBefore}, ran later ${later}`);
  await switchOff(A, "REAL_DATA", "Gate: back off");

  // ── Members for the rest. ──
  const B = await platformAccount("ownerB", "PLATFORM_OWNER");
  const C = await platformAccount("adminC", "PLATFORM_ADMIN");
  const D = await platformAccount("supportD", "PLATFORM_SUPPORT");
  const E = await platformAccount("viewerE", "PLATFORM_VIEWER");
  const F = await platformAccount("nomfaF", "PLATFORM_ADMIN", false);
  // C9: an enrolled member with an open session (administrators without an authenticator get no session at all).
  const L = await platformAccount("lockL", "PLATFORM_VIEWER");
  const outsider = await platformAccount("outsider", undefined);
  const G = await platformAccount("grantG", undefined);

  // ── C7 (part 1): pause; every AI path refuses on the next request. ──
  await pauseAi(A, "Gate: the kill switch");
  const doctor = await prisma.user.findUniqueOrThrow({ where: { email: "doctor1@amc-demo.aarogya" }, select: { id: true } });
  const patient = await prisma.patient.findFirstOrThrow({ where: { facilityId: PUNE }, select: { id: true } });
  const staffActor = { kind: "STAFF" as const, userId: doctor.id, role: "DOCTOR" as const, facilityId: PUNE };
  const paused = await Promise.all([
    refused(askAi(staffActor, { mode: "CHART_QA", patientId: patient.id, question: "Any allergies?" })),
    refused(askKnowledge(staffActor, { question: "How should hands be cleaned?" })),
    refused(askOps(staffActor, { question: "How many beds are free?" })),
    refused(chatGeneral(staffActor, { message: "What is HbA1c?" })),
  ]);

  // ── C5: every dangerous kind, two people. ──
  const evaluation = await recordLanguageEvaluation({ userId: A.userId }, { language: "ta", link: "gate", summary: { kind: "gate" } });
  const hospAdmin = await prisma.user.findUniqueOrThrow({ where: { email: "admin@amc-demo.aarogya" }, select: { id: true } });
  const tz = await requestTimeZoneChange({ userId: hospAdmin.id, facilityId: PUNE }, { timeZone: "Asia/Kathmandu", writtenRequest: "Gate: a written request" }).catch(() => null);
  const tzId = tz && typeof tz === "object" && "id" in tz ? String((tz as { id: string }).id) : (await prisma.facilityTimeZoneChange.findFirst({ where: { facilityId: PUNE, status: "REQUESTED" }, select: { id: true } }))?.id;
  const victimOrg = await prisma.organization.create({ data: { name: `Gate org ${tag}`, slug: `gate-org-${tag}` } });
  const victimOrg2 = await prisma.organization.create({ data: { name: `Gate org two ${tag}`, slug: `gate-org2-${tag}` } });
  // External knowledge on a throwaway organisation (never the demo hospital's: later gates expect it off).
  const knowledgeOrg = await prisma.organization.create({ data: { name: `Gate org three ${tag}`, slug: `gate-org3-${tag}` } });
  // Console 2: an announcement to every hospital, and a flag marked dangerous turned on for one.
  const announceAll = await prisma.announcement.create({ data: { title: `Gate announcement ${tag}`, body: "Gate: a message to every hospital admin.", audience: "ALL", status: "DRAFT", createdByUserId: A.userId } });
  const dangerFlag = await prisma.featureFlag.create({ data: { key: `gate.danger.${tag}`, description: "Gate: a dangerous flag", dangerous: true } });
  // Security wave 2: a staff member whose second factor the platform resets (STAFF_MFA_RESET).
  const resetVictim = await prisma.user.create({ data: { email: `gate-mfa-victim-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role: "NURSE", displayName: "Gate reset victim" } });
  { const b = await beginTotpEnrolment(resetVictim.id); await confirmTotpEnrolment(resetVictim.id, hotp(base32Decode(b.secret), stepAt(Date.now()))); }
  const params: Record<DangerousKind, Record<string, unknown>> = {
    REAL_DATA_ON: {}, PHI_ANTHROPIC_ON: {}, PHI_VOYAGE_ON: {}, AI_RESUME: {},
    EXTERNAL_KNOWLEDGE_ON: { organizationId: knowledgeOrg.id }, LANGUAGE_ON: { language: "ta", evaluationId: evaluation.id },
    CLINICAL_SIGNOFF_RECORD: { advisorName: "Gate Advisor", reference: `GATE-${tag}`, signedOffAt: "2026-12-01" }, CLINICAL_SIGNOFF_REVOKE: { signOffId: "set-below", revokeReason: "Gate revoke" },
    ORG_SUSPEND: { organizationId: victimOrg.id }, ORG_OFFBOARD: { organizationId: victimOrg2.id },
    MEMBER_GRANT_PRIVILEGED: { userId: G.userId, role: "PLATFORM_ADMIN" }, MEMBER_REMOVE_PRIVILEGED: { memberId: "set-below" },
    FACILITY_TIME_ZONE: { requestId: tzId ?? "missing", decision: "REJECT" },
    ANNOUNCE_ALL: { announcementId: announceAll.id }, FLAG_ON_DANGEROUS: { flagKey: dangerFlag.key, organizationId: knowledgeOrg.id },
    STAFF_MFA_RESET: { userId: resetVictim.id },
  };
  const effect: Record<DangerousKind, () => Promise<boolean>> = {
    REAL_DATA_ON: () => switchOn("REAL_DATA"), PHI_ANTHROPIC_ON: () => switchOn("PHI_ANTHROPIC"), PHI_VOYAGE_ON: () => switchOn("PHI_VOYAGE"),
    AI_RESUME: async () => !(await switchOn("AI_PAUSED")),
    EXTERNAL_KNOWLEDGE_ON: async () => (await prisma.configurationOverride.count({ where: { key: "ai.knowledge.external_providers", organizationId: knowledgeOrg.id, status: "PUBLISHED", value: "true" } })) > 0,
    LANGUAGE_ON: () => aiLanguageEnabled("ta"),
    CLINICAL_SIGNOFF_RECORD: async () => !!(await activeSignOff()),
    CLINICAL_SIGNOFF_REVOKE: async () => !(await activeSignOff()),
    ORG_SUSPEND: async () => (await prisma.organization.findUniqueOrThrow({ where: { id: victimOrg.id } })).status === "SUSPENDED",
    ORG_OFFBOARD: async () => (await prisma.organization.findUniqueOrThrow({ where: { id: victimOrg2.id } })).status === "DEACTIVATED",
    MEMBER_GRANT_PRIVILEGED: async () => (await prisma.platformMember.findUnique({ where: { userId: G.userId } }))?.role === "PLATFORM_ADMIN",
    MEMBER_REMOVE_PRIVILEGED: async () => !!(await prisma.platformMember.findUnique({ where: { userId: G.userId } }))?.removedAt,
    FACILITY_TIME_ZONE: async () => (await prisma.facilityTimeZoneChange.findUnique({ where: { id: tzId ?? "missing" } }))?.status === "REJECTED",
    ANNOUNCE_ALL: async () => (await prisma.announcement.findUniqueOrThrow({ where: { id: announceAll.id } })).status === "SENT",
    FLAG_ON_DANGEROUS: async () => (await prisma.facilityFeature.findUnique({ where: { flagKey_organizationId: { flagKey: dangerFlag.key, organizationId: knowledgeOrg.id } } }))?.enabled === true,
    STAFF_MFA_RESET: async () => (await prisma.user.findUniqueOrThrow({ where: { id: resetVictim.id } })).mfaEnabledAt === null,
  };
  const order: DangerousKind[] = ["REAL_DATA_ON", "PHI_ANTHROPIC_ON", "PHI_VOYAGE_ON", "EXTERNAL_KNOWLEDGE_ON", "LANGUAGE_ON", "CLINICAL_SIGNOFF_RECORD", "CLINICAL_SIGNOFF_REVOKE", "ORG_SUSPEND", "ORG_OFFBOARD", "MEMBER_GRANT_PRIVILEGED", "MEMBER_REMOVE_PRIVILEGED", "FACILITY_TIME_ZONE", "AI_RESUME", "ANNOUNCE_ALL", "FLAG_ON_DANGEROUS", "STAFF_MFA_RESET"];
  const c5: string[] = [];
  for (const kind of order) {
    if (kind === "CLINICAL_SIGNOFF_REVOKE") params[kind].signOffId = (await activeSignOff())?.id ?? "none";
    if (kind === "MEMBER_REMOVE_PRIVILEGED") params[kind].memberId = (await prisma.platformMember.findUnique({ where: { userId: G.userId } }))?.id ?? "none";
    const beforeEffect = await effect[kind]();
    const bySupport = await refused(requestDangerous(D, kind, params[kind], "Gate: support may not request", await code(D)));
    const byViewer = await refused(requestDangerous(E, kind, params[kind], "Gate: a viewer may not request", await code(E)));
    const noCode = await refused(requestDangerous(A, kind, params[kind], "Gate: no fresh code", "000000"));
    const req = await requestDangerous(A, kind, params[kind], `Gate: two people for ${kind}`, await code(A));
    const unchanged = (await effect[kind]()) === beforeEffect;
    const self = await refused(approveDangerous(A, req.id, await code(A)));
    const approver = kind === "MEMBER_GRANT_PRIVILEGED" || kind === "MEMBER_REMOVE_PRIVILEGED" ? B : C;
    const ok = await refused(approveDangerous(approver, req.id, await code(approver)));
    const done = await effect[kind]();
    if (!(bySupport === "ROLE" && byViewer === "ROLE" && noCode === "REAUTH" && req.executeAfter === null && unchanged && self === "SAME_PERSON" && ok === null && done)) c5.push(`${kind}: support ${bySupport}, viewer ${byViewer}, no code ${noCode}, unchanged ${unchanged}, self ${self}, approve ${ok}, effect ${done}`);
  }
  report(`C5: two people for every dangerous kind (${DANGEROUS_KINDS.length}): requester can't approve, support and viewer can't request, a fresh code each time, the change only on approval`, c5.length === 0 && order.length === DANGEROUS_KINDS.length, c5.join(" | ") || `${order.length} kinds`);

  // ── C7 (part 2): resumed by AI_RESUME above. ──
  const resumed = await refused(askOps(staffActor, { question: "How many beds are free?" }));
  report("C7: the kill switch refuses the next request on every AI path (record, knowledge, operations, assistant); resuming brings it back",
    paused.every((x) => x === "AI_PAUSED") && resumed !== "AI_PAUSED", `paused ${paused.join(", ")}; after resume ${resumed ?? "answered"}`);
  // Put back what later gates expect off: the data keys, and the language switched on in C5.
  for (const k of ["REAL_DATA", "PHI_ANTHROPIC", "PHI_VOYAGE"] as const) await switchOff(A, k, "Gate: back off");
  await setLanguageSwitch({ userId: A.userId }, { language: "ta", enabled: false, reason: "Gate: back off" });

  // ── C4 ──
  const sqlRefused = await Promise.all([
    refused(prisma.$executeRawUnsafe(`UPDATE "PlatformAuditLog" SET "outcome" = 'DONE'`)),
    refused(prisma.$executeRawUnsafe(`DELETE FROM "PlatformAuditLog"`)),
    refused(prisma.$executeRawUnsafe(`TRUNCATE "PlatformAuditLog"`)),
  ]);
  report("C4: the platform audit log refuses update, delete and truncate, even in SQL", sqlRefused.every((x) => x !== null), sqlRefused.join(", "));

  // ── C2 (database part) ──
  const hospitalRole = await refused(prisma.platformMember.create({ data: { userId: hospAdmin.id, role: "PLATFORM_VIEWER" } }));

  // ── C8 fixtures: a synthetic patient with clinical canaries. ──
  const reg = await registerPatientAccount({ facilityId: PUNE, fullName: CANARY.name, email: CANARY.email, passwordHash: "x", sex: "F", phone: CANARY.phone, dob: new Date("1980-02-02") });
  let uhid = "";
  const personId = reg.status === "LINKED_NEW" ? (await prisma.personAccount.findUniqueOrThrow({ where: { userId: reg.userId } })).personId : null;
  if (personId) {
    await prisma.person.update({ where: { id: personId }, data: { dataClassification: "SYNTHETIC" } });
    // A verified phone is a person contact (registration keeps the typed one on the hospital record only).
    await prisma.personContact.create({ data: { personId, kind: "PHONE", value: CANARY.phone, verifiedAt: new Date() } });
    const link = await prisma.personPatientLink.findFirstOrThrow({ where: { personId }, select: { patientId: true } });
    await prisma.problem.create({ data: { patientId: link.patientId, diagnosis: `${CANARY.diagnosis} (Aadhaar ${CANARY.aadhaar} noted by mistake)`, status: "ACTIVE" } });
    uhid = (await prisma.patient.findUniqueOrThrow({ where: { id: link.patientId }, select: { uhid: true } })).uhid;
    await prisma.allergy.create({ data: { patientId: link.patientId, substance: CANARY.allergy, severity: "MODERATE", reaction: CANARY.allergy } }).catch(() => undefined);
    // Console 3: the canary also feeds the new metrics: a session (today's sign-up cohort) and an AI question (budgets,
    // provider health) whose stored intent carries the canary diagnosis.
    await prisma.userSession.create({ data: { userId: reg.userId, tokenHash: createHash("sha256").update(`canary-${tag}`).digest("hex"), expiresAt: new Date(Date.now() + 86_400_000), lastSeenAt: new Date() } });
    await prisma.aiInteraction.create({ data: { id: randomUUID(), organizationId: (await prisma.facility.findUniqueOrThrow({ where: { id: PUNE }, select: { organizationId: true } })).organizationId, facilityId: PUNE, userId: reg.userId, personId, role: "PATIENT", mode: "PATIENT_QA", language: "en", model: "mock", embeddingModel: "mock-hash-1024", embeddingVersion: 1, outcome: "ANSWERED", retrievedChunkIds: [], citedChunkIds: [], latencyMs: 120, metadataExpiresAt: new Date(Date.now() + 365 * 86_400_000), tier: 2, provider: "mock", intent: `PATIENT_QA:${CANARY.diagnosis}`, inputTokens: 900, outputTokens: 200 } });
  }

  // Clinic first: a clinic (a new tenant type) with the same canaries on a walk-in, a visit and a prescription. The
  // console shows clinics as counts only ("<5" under five), never the clinic's patients.
  const clinic = await clinicWithDoctor(await platformVerifier(), `Canary Clinic ${tag}`);
  const cDoc = await clinicCtx(clinic.userId, clinic.facilityId);
  const cDesk = await clinicCtx((await clinicStaff(clinic.facilityId)).userId, clinic.facilityId);
  const cTok = await registerWalkIn(cDesk, { fullName: `${CANARY.name} Walkin`, sex: "FEMALE", ageYears: 44, phone: `97${CANARY.phone.slice(2)}` });
  const cVis = await startVisit(cDoc, { tokenId: cTok.tokenId });
  await saveVisit(cDoc, cVis.encounterId, { note: `${CANARY.allergy} reported`, diagnoses: [CANARY.diagnosis] });
  await signPrescription(cDoc, cVis.encounterId, { lines: [{ inn: "Paracetamol", strength: "650 mg", form: "TAB", dose: "1", frequency: "SOS", days: 3, timing: "AFTER_FOOD" }] });
  const clinicUhid = (await prisma.patient.findUniqueOrThrow({ where: { id: cTok.patientId }, select: { uhid: true } })).uhid;
  // Labs: the clinic's canary patient is also ordered tests at a lab, accepted (the lab's own record, the same canary
  // name), entered with a critical value and released. The console shows labs as counts only.
  const canaryLab = await labWithPathologist(await platformVerifier(), `Canary Lab ${tag}`);
  const labTech = await labCtx((await labStaff(canaryLab.facilityId)).userId, canaryLab.facilityId);
  const labTests = (await labCatalogue(canaryLab.facilityId)).tests;
  const canaryReq = await orderLabTests(cDoc, cVis.encounterId, { labFacilityId: canaryLab.facilityId, catalogTestIds: [labTests.find((t) => t.code.endsWith("-FBS"))!.id] });
  const canaryAcc = await acceptRequisition(labTech, canaryReq.id);
  await markCollected(labTech, canaryAcc.accessionId);
  await receiveSamples(labTech, canaryAcc.accessionId);
  await enterLabResults(labTech, canaryAcc.accessionId, { values: (await accessionView(labTech, canaryAcc.accessionId)).tests.map((t) => ({ orderId: t.orderId, value: "451" })) });
  await releaseAccession(await labCtx(canaryLab.userId, canaryLab.facilityId), canaryAcc.accessionId);
  const labUhid = (await prisma.patient.findUniqueOrThrow({ where: { id: (await prisma.labAccession.findUniqueOrThrow({ where: { id: canaryAcc.accessionId } })).patientId }, select: { uhid: true } })).uhid;

  // ── HTTP ──
  // The email outbox (used in-process above) is refused by a production server at startup: not passed to it.
  const { base, child } = await startServer({ ADMIN_HOST: "127.0.0.1", CRON_SECRET: CANARY.secret, EMAIL_PROVIDER: "" });
  const consoleBase = base; // http://127.0.0.1:<port>
  const publicBase = base.replace("127.0.0.1", "localhost");
  let n = 0;
  const xff = () => `10.233.${Math.floor(++n / 250)}.${n % 250}`;
  const signIn = async (m: { email: string; secret?: Buffer; userId: string }, password = PW) => {
    const r = await fetch(`${consoleBase}/api/scholar-auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": xff() }, body: JSON.stringify({ email: m.email, password }) });
    const body = await r.json().catch(() => ({}));
    let cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    if (body?.mfaRequired && m.secret?.length) {
      await prisma.user.update({ where: { id: m.userId }, data: { mfaLastStep: null } });
      const r2 = await fetch(`${consoleBase}/api/scholar-auth/mfa`, { method: "POST", headers: { "content-type": "application/json", cookie, "x-forwarded-for": xff() }, body: JSON.stringify({ code: hotp(m.secret, stepAt(Date.now())) }) });
      cookie = r2.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      return { status: r2.status, cookie, mfaRequired: true, detail: `login ${r.status}, code ${r2.status}${r2.ok ? "" : ` ${(await r2.text()).slice(0, 80)}`}` };
    }
    return { status: r.status, cookie, mfaRequired: !!body?.mfaRequired, detail: `login ${r.status}` };
  };
  const demoOrgId = (await prisma.facility.findUniqueOrThrow({ where: { id: PUNE }, select: { organizationId: true } })).organizationId;
  const BASE_PAGES = ["/console", "/console/approvals", "/console/hospitals", "/console/doctors", "/console/people", "/console/patients", "/console/switches", "/console/ai", "/console/health", "/console/security", "/console/compliance", "/console/integrations", "/console/incidents", "/console/pipeline", "/console/growth", "/console/network", "/console/records", "/console/launch", "/console/infra", "/console/support", "/console/comms", "/console/team", "/console/flags", `/console/hospitals/${demoOrgId}`,
    // Console 3: the new screens' content (cohorts, staff activity, gaps, budgets, provider health, Vercel) under the new filters.
    `/console/growth?range=90d&state=Maharashtra&role=DOCTOR&organizationId=${demoOrgId}`, "/console/network?range=30d&city=Pune&language=en", `/console/ai?range=30d&organizationId=${demoOrgId}&facilityId=${PUNE}`, `/console/hospitals/${demoOrgId}?range=30d&role=NURSE`, "/console?range=30d&state=Maharashtra"];
  // Command centre: every screen in the navigation (one list for the sidebar, palette and this crawl), the operations
  // drill-down, and every CSV export the console offers.
  const PAGES = [...new Set([...BASE_PAGES, ...ALL_SCREENS.map((x) => x.href), `/console/operations/${demoOrgId}`])];
  const EXPORTS = [...EXPORTABLE];
  const VIEWS = ["overview", "growth", "records", "network", "hospitals", "doctors", "people", "switches", "ai", "health", "security", "compliance", "integrations", "incidents", "pending"];
  try {
    // C1
    const pub = await Promise.all([...PAGES.slice(0, 3), "/api/console/view/overview", "/console/login"].map((p) => fetch(publicBase + p, { redirect: "manual" }).then((r) => r.status)));
    const consoleOnlyServes = await Promise.all(["/", "/patient/login", "/hospital-os", "/api/hospital/patients", "/platform/doctors"].map((p) => fetch(consoleBase + p, { redirect: "manual" }).then((r) => r.status)));
    const login = await fetch(consoleBase + "/console/login");
    const csp = login.headers.get("content-security-policy") ?? "";
    report("C1: the console is 404 on another host; the console host serves nothing else; noindex and the console's own CSP",
      pub.every((s) => s === 404) && consoleOnlyServes.every((s) => s === 404) && login.status === 200 && /noindex/.test(login.headers.get("x-robots-tag") ?? "") && /frame-ancestors 'none'/.test(csp) && !/razorpay|googleapis|unsplash|cloudfront/.test(csp),
      `public host ${pub.join("/")}; console host other paths ${consoleOnlyServes.join("/")}`);

    // C2 / C9 sign-ins
    const sA = await signIn(A), sE = await signIn(E), sD = await signIn(D), sF = await signIn(F), sL = await signIn(L), sOut = await signIn(outsider);
    // A hospital admin (who enrols an authenticator before any session, security wave 1) signed in on the console host
    // is still no console member.
    const hospCookie = await loginAs(consoleBase, "admin@amc-demo.aarogya", "Hospital@123");
    const view = (cookie: string) => fetch(`${consoleBase}/api/console/view/overview`, { headers: { cookie } }).then(async (r) => `${r.status}:${(await r.json().catch(() => ({}))).code ?? ""}`);
    const [vA, vF, vOut, vHosp] = await Promise.all([view(sA.cookie), view(sF.cookie), view(sOut.cookie), view(hospCookie)]);
    report("C2: a member signs in with password then code; without an authenticator, not a member, or a hospital admin: refused; no console role on a hospital account",
      sA.mfaRequired && sA.status === 200 && vA.startsWith("200") && vF === "401:SIGN_IN" && sF.detail === "login 403" && vOut === "403:NOT_A_CONSOLE_MEMBER" && vHosp === "403:NOT_A_CONSOLE_MEMBER" && hospitalRole !== null,
      `member ${vA} (${sA.detail}); no authenticator ${vF} (${sF.detail}); not a member ${vOut}; hospital admin ${vHosp}; database ${hospitalRole}`);

    // C3 viewer: every op
    const OPS = ["dangerous.request", "dangerous.approve", "dangerous.cancel", "ai.pause", "maintenance", "switch.off", "member.add", "member.remove", "session.revoke", "hospitalAdmin.lock", "hospitalAdmin.mfaReset", "patient.lookup", "patient.lock", "patient.closure", "doctor.decide", "hospital.onboard", "incident.declare", "incident.entry"];
    const viewerOps = await Promise.all(OPS.map((op) => fetch(`${consoleBase}/api/console/act`, { method: "POST", headers: { "content-type": "application/json", cookie: sE.cookie }, body: JSON.stringify({ op, kind: "REAL_DATA_ON", reason: "viewer tries", code: "000000", id: "x", key: "REAL_DATA", on: true, email: E.email, role: "PLATFORM_VIEWER", memberId: "x", userId: "x", personId: "x", phone: CANARY.phone, decision: "CANCEL", caseId: "x", title: "viewer incident", severity: "SEV3", incidentId: "x", text: "x" }) }).then((r) => r.status)));
    report("C3: a viewer is refused every console action", viewerOps.every((s) => s === 403), OPS.map((o, i) => `${o} ${viewerOps[i]}`).filter((x) => !x.endsWith("403")).join(", ") || `${OPS.length} actions, all 403`);

    // C8 canary crawl, as support (who may look patients up)
    const lookup = await fetch(`${consoleBase}/api/console/act`, { method: "POST", headers: { "content-type": "application/json", cookie: sD.cookie }, body: JSON.stringify({ op: "patient.lookup", phone: CANARY.phone, reason: "Gate: canary lookup" }) });
    const lookupText = await lookup.text();
    const partial = await fetch(`${consoleBase}/api/console/act`, { method: "POST", headers: { "content-type": "application/json", cookie: sD.cookie }, body: JSON.stringify({ op: "patient.lookup", phone: CANARY.phone.slice(-6), reason: "Gate: partial lookup" }) });
    const crawled: string[] = [];
    // Console 2: the rollups include this run's canary patient (as counts); every new route and every export is crawled.
    await rollupDay(new Date());
    for (const p of PAGES) crawled.push(await (await fetch(consoleBase + p, { headers: { cookie: sA.cookie } })).text());
    for (const v of VIEWS) crawled.push(await (await fetch(`${consoleBase}/api/console/view/${v}`, { headers: { cookie: sA.cookie } })).text());
    crawled.push(lookupText);
    crawled.push(await (await fetch(`${consoleBase}/api/console/search?q=${encodeURIComponent(CANARY.name.split(" ")[1])}`, { headers: { cookie: sA.cookie } })).text());
    for (const view of EXPORTS) crawled.push(await (await fetch(`${consoleBase}/api/console/export`, { method: "POST", headers: { "content-type": "application/json", cookie: sA.cookie }, body: JSON.stringify({ view, query: "range=30d", reason: "Gate: canary crawl of the export" }) })).text());
    // Command centre §19: every report template, generated by the owner, as HTML, PDF (its text) and CSV.
    for (const t of Object.keys(TEMPLATES)) {
      const g = await (await fetch(`${consoleBase}/api/console/act`, { method: "POST", headers: { "content-type": "application/json", cookie: sA.cookie }, body: JSON.stringify({ op: "report.generate", template: t, query: "range=30d", filters: t === "HOSPITAL_OPERATIONS" ? { organizationId: demoOrgId } : {} }) })).json() as { id?: string };
      crawled.push(await (await fetch(`${consoleBase}/console/reports/${g.id}`, { headers: { cookie: sA.cookie } })).text());
      const pdf = await fetch(`${consoleBase}/api/console/reports/${g.id}/pdf`, { headers: { cookie: sA.cookie } });
      crawled.push(pdf.ok ? await pdfText(new Uint8Array(await pdf.arrayBuffer())) : `pdf ${pdf.status}`);
      crawled.push(await (await fetch(`${consoleBase}/api/console/reports/${g.id}/csv`, { headers: { cookie: sA.cookie } })).text());
    }
    // The action responses too (as support: a lookup by id, a refused partial lookup; as owner: an incident declared).
    crawled.push(await (await fetch(`${consoleBase}/api/console/act`, { method: "POST", headers: { "content-type": "application/json", cookie: sD.cookie }, body: JSON.stringify({ op: "patient.lookup", personId, reason: "Gate: canary lookup by id" }) })).text());
    crawled.push(await partial.clone().text().catch(() => ""));
    crawled.push(await (await fetch(`${consoleBase}/api/console/act`, { method: "POST", headers: { "content-type": "application/json", cookie: sA.cookie }, body: JSON.stringify({ op: "incident.declare", title: "Gate canary incident", severity: "SEV3" }) })).text());
    const needles = [CANARY.name, CANARY.diagnosis, CANARY.allergy, CANARY.phone, CANARY.secret, CANARY.name.split(" ")[1], CANARY.aadhaar, CANARY.email, ...(uhid ? [uhid] : []), clinicUhid, labUhid, canaryAcc.code, `97${CANARY.phone.slice(2)}`]; // Ids are opaque (the spine lists aggregate ids by design), so a patient or visit id is not a canary.
    const leaks = needles.filter((x) => crawled.some((t) => t.includes(x)));
    for (const x of leaks) { const t = crawled.find((c) => c.includes(x))!; const i = t.indexOf(x); console.log(`  leak context: …${t.slice(Math.max(0, i - 80), i).replace(/[0-9]/g, "#")}<NEEDLE>${t.slice(i + x.length, i + x.length + 30).replace(/[0-9]/g, "#")}…`); }
    const audited = await prisma.platformAuditLog.count({ where: { action: "patient.lookup", targetId: personId ?? undefined } });
    report("C8: no clinical canary, name, full phone or secret in any console page or API response; a lookup shows the masked phone, needs the exact number, and is audited",
      leaks.length === 0 && lookup.status === 200 && lookupText.includes(`••••••${CANARY.phone.slice(-4)}`) && partial.status === 400 && audited >= 1 && crawled.length === PAGES.length + VIEWS.length + EXPORTS.length + Object.keys(TEMPLATES).length * 3 + 5,
      leaks.length ? `LEAKED ${leaks.length}: needle #${leaks.map((x) => needles.indexOf(x)).join(", #")} in ${leaks.map((x) => { const i = crawled.findIndex((t) => t.includes(x)); return i < PAGES.length ? PAGES[i] : `response #${i}`; }).join(", ")} of ${PAGES.length} pages, ${VIEWS.length} views` : `${crawled.length} responses; lookup ${lookup.status}; partial ${partial.status}; audited ${audited}`);

    // Clinic first: the network screen counts providers by kind (clinics included), and clinic activity as counts.
    const network = await (await fetch(`${consoleBase}/api/console/view/network`, { headers: { cookie: sA.cookie } })).json() as { providersByKind?: { cells: { key: string; value: unknown }[] }; clinicActivity?: { cells: { key: string; value: unknown }[] } };
    const clinicCell = network.providersByKind?.cells.find((c) => c.key === "CLINIC");
    const cellsOk = (xs?: { cells: { value: unknown }[] }) => !!xs && xs.cells.every((c) => c.value === "<5" || (typeof c.value === "number" && (c.value === 0 || c.value >= 5)));
    report("C8b: the console shows clinics as aggregates only: providers by kind and clinic activity, under 5 shown as <5",
      !!clinicCell && cellsOk(network.providersByKind) && cellsOk(network.clinicActivity) && (network.clinicActivity?.cells.length ?? 0) >= 1,
      `CLINIC ${JSON.stringify(clinicCell?.value)}; activity ${JSON.stringify(network.clinicActivity?.cells)}`);

    const labCells = (network as { labActivity?: { cells: { key: string; value: unknown }[] } }).labActivity;
    report("C8c: the console shows labs as aggregates only: lab activity as counts, under 5 shown as <5",
      cellsOk(labCells) && (labCells?.cells.length ?? 0) >= 1 && !!network.providersByKind?.cells.find((c) => c.key === "LAB"),
      `activity ${JSON.stringify(labCells?.cells)}`);

    // C9 lockout
    for (let i = 0; i < 5; i++) await fetch(`${consoleBase}/api/scholar-auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": xff() }, body: JSON.stringify({ email: L.email, password: "wrong password here" }) });
    // The route's own limit (in the server's memory) now answers 429 to any try; the lock is the account's own, and its
    // existing console session is refused too.
    const fm = await prisma.platformMember.findUniqueOrThrow({ where: { userId: L.userId }, select: { lockedUntil: true } });
    const sessionAfter = await view(sL.cookie);
    report("C9: 5 failed console sign-ins lock the account for 30 minutes; its open console session is refused while locked",
      !!fm.lockedUntil && fm.lockedUntil.getTime() > Date.now() + 25 * 60_000 && sessionAfter === "423:LOCKED", `locked until ${fm.lockedUntil?.toISOString() ?? "—"}; session ${sessionAfter}`);

    // C7 over HTTP: pause, then the AI route answers 503.
    await pauseAi(A, "Gate: HTTP kill switch");
    const doctorLogin = await fetch(`${publicBase}/api/scholar-auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": xff() }, body: JSON.stringify({ email: "doctor1@amc-demo.aarogya", password: "Hospital@123" }) });
    const dc = doctorLogin.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const ai = await fetch(`${publicBase}/api/ai/ask`, { method: "POST", headers: { "content-type": "application/json", cookie: dc, "x-forwarded-for": xff() }, body: JSON.stringify({ mode: "CHART_QA", patientId: patient.id, question: "Any allergies?" }) });
    report("C7b: over HTTP, the AI route answers 503 AI_PAUSED the moment the switch is on", ai.status === 503, `${ai.status}`);
    await prisma.platformSwitch.update({ where: { key: "AI_PAUSED" }, data: { enabled: false } }); // gate cleanup (resume itself is C5)
  } finally { child.kill(); }

  // ── C11 ── the first owner only by the CLI: a weak password refused; with no owner, one is made; a second refused.
  {
    const { spawnSync } = await import("node:child_process");
    const cli = (email: string, password: string) => spawnSync("npx", ["tsx", "scripts/platform-bootstrap-owner.ts", "--email", email, "--name", "Gate First Owner"], { input: `${password}\n`, encoding: "utf8", env: process.env, cwd: process.cwd() });
    await prisma.platformMember.updateMany({ where: { removedAt: null }, data: { removedAt: new Date() } });
    const weak = cli(`first-owner-weak-${tag}@verify.aarogya`, "password1234");
    const made = cli(`first-owner-${tag}@verify.aarogya`, "granite willow ember compass");
    const owner = await prisma.platformMember.findFirst({ where: { removedAt: null, role: "PLATFORM_OWNER", user: { email: `first-owner-${tag}@verify.aarogya` } } });
    const again = cli(`first-owner-two-${tag}@verify.aarogya`, "granite willow ember compass two");
    const noRoute = (await import("node:fs")).readdirSync("src/app/api/console").join(",");
    report("C11: the first owner only by the one-time CLI: a weak password refused; with no owner it creates one; a second run refused; no web route for it",
      weak.status !== 0 && made.status === 0 && !!owner && again.status !== 0 && /already exists/.test(again.stderr) && !/bootstrap|owner/i.test(noRoute),
      `weak ${weak.status}, first ${made.status}, second ${again.status}`);
    await prisma.platformMember.updateMany({ where: { removedAt: null }, data: { removedAt: new Date() } });
  }

  // ── C10 ──
  const [rows, events] = await Promise.all([prisma.platformAuditLog.count(), prisma.domainEventOutbox.count({ where: { eventType: "PlatformActionRecorded" } })]);
  report("C10: every console action is one audit row and one PlatformActionRecorded event", rows > 40 && rows === events, `${rows} audit rows, ${events} events`);

  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
