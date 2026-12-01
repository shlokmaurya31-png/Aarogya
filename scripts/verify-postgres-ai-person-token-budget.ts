/**
 * RAG Phase 6a, decision 3b — the daily token budget per person for
 * patient-facing AI requests (src/lib/rag/personTokenBudget.ts). Synthetic
 * people at the Pune facility, mock providers; the budget override is reset
 * at the end.
 *
 *   P1  the budget is platform-only: a platform administrator sets it
 *       (change ledger and audit log); a hospital or organisation
 *       administrator cannot. The default is 200,000.
 *   P2  under the budget a patient's request is answered and counted against
 *       their Person; a staff member's request about the same person is
 *       not counted
 *   P3  at 100% the patient's next request that needs the model is refused:
 *       429 PERSON_TOKEN_BUDGET, the message in their language, logged
 *       RATE_LIMITED, the provider never called
 *   P4  one AiPersonTokenBudgetReached event per person per 24 hours, counts
 *       only (no question, answer or name); a second refusal raises none
 *   P5  a household proxy's requests count against the member they act for,
 *       never the proxy: the member's budget refuses the proxy, while the
 *       proxy's own record still answers
 *   P6  answers that need no model are never blocked: the assistant's safety
 *       line, "no record" before the model
 *   P7  the portal assistant (record-free) is refused at 100% with the message
 *   P8  staff requests about an over-budget person, and another person, are
 *       untouched
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/db";
import { registerAllConsumers } from "../src/lib/runner/consumers";
import { askAi, AskError, type AskResult } from "../src/lib/rag/ask";
import { chatGeneral as askAssistant } from "../src/lib/rag/assistant";
import { getRecordAnswerProvider, setRecordAnswerProviderForTest, type RecordAnswerProvider } from "../src/lib/ai/record";
import { setOverride, publishOverride, resetOverride } from "../src/lib/config/overrides";
import { loadActorMemberships } from "../src/lib/auth/tenantContext";
import { reindexPerson } from "../src/lib/rag/indexer";
import { enableAiLanguagesForTests } from "./lib/aiLanguages";
import { DEFAULT_PERSON_DAILY_TOKEN_BUDGET, PERSON_TOKEN_BUDGET_KEY, PERSON_TOKEN_BUDGET_MESSAGES, personTokenBudget, personTokensUsed } from "../src/lib/rag/personTokenBudget";
import { PUNE, drain, lab, reporter, sharer, staff, tag } from "./lib/shareFixture";
import { child, guardianAiConsent, manager } from "./lib/householdFixture";
import { decidePersonConsent } from "../src/lib/person/consent";

const { report, done } = reporter();
// The household's parental-consent code is read from the SMS outbox (as the proxy-leaks and guardian-consent gates do).
process.env.SMS_PROVIDER = "outbox";
process.env.AI_TEXT_KEY_VERSION ??= "1";
process.env.AI_TEXT_KEY_1 ??= randomBytes(32).toString("base64");

async function refusal(p: Promise<unknown>): Promise<{ code: string; detail?: string } | null> {
  try { await p; return null; } catch (err) { if (err instanceof AskError) return { code: err.code, detail: err.detail }; throw err; }
}

async function main() {
  registerAllConsumers();
  setRecordAnswerProviderForTest(null);
  const mock = getRecordAnswerProvider();
  let calls = 0;
  setRecordAnswerProviderForTest({ id: "mock", answerFromRecord: (req, permit) => { calls += 1; return mock.answerFromRecord(req, permit); } } satisfies RecordAnswerProvider);

  const org = (await prisma.facility.findUniqueOrThrow({ where: { id: PUNE }, select: { organizationId: true } })).organizationId;
  const scope = { scope: "ORGANIZATION" as const, organizationId: org };
  const platform = await prisma.user.create({ data: { email: `ptb-platform-${tag}@verify.aarogya`, passwordHash: "x", role: "AAROGYA_ADMIN", displayName: "Person budget gate platform admin" } });
  const platformM = await loadActorMemberships(platform.id, "AAROGYA_ADMIN");
  const hospitalAdmin = await staff(PUNE, "HOSPITAL_ADMIN");
  await prisma.organizationMembership.upsert({ where: { userId_organizationId: { userId: hospitalAdmin.userId, organizationId: org } }, update: { isAdmin: true }, create: { userId: hospitalAdmin.userId, organizationId: org, isAdmin: true } });
  const setBudget = async (n: number) => {
    await setOverride(platformM, { ...scope, key: PERSON_TOKEN_BUDGET_KEY, value: String(n), reason: "person token budget gate" });
    await publishOverride(platformM, { ...scope, key: PERSON_TOKEN_BUDGET_KEY, reason: "person token budget gate" });
  };

  // People: a patient (P) with a treating doctor, another person (Q), a guardian (G) and her child (C).
  const doctor = await staff(PUNE, "DOCTOR");
  const withRecord = async (who: { personId: string; pune: string; punEnc: string }, language = "en") => {
    await prisma.person.update({ where: { id: who.personId }, data: { preferredLanguage: language } });
    await prisma.encounter.update({ where: { id: who.punEnc }, data: { attendingStaffId: doctor.staffId } });
    await lab(who.pune, who.punEnc, "Hemoglobin", "10.9", new Date("2026-10-01T08:00:00Z"));
    await prisma.diagnosis.create({ data: { patientId: who.pune, encounterId: who.punEnc, diagnosis: "Iron deficiency anaemia", code: "D50.9", codeSystem: "ICD-10", type: "FINAL", diagnosedByStaffId: doctor.staffId } });
  };
  const P = await sharer();
  await withRecord(P, "hi");
  const Q = await sharer();
  await withRecord(Q);
  const G = await manager();
  await withRecord({ personId: G.personId, pune: G.pune, punEnc: G.punEnc });
  const C = await child(G, 9, `Budget child ${tag}`);
  const cPatient = await prisma.patient.create({ data: { uhid: `PTB-${tag}`, facilityId: PUNE, fullName: `Budget child ${tag}`, sex: "F" } });
  await prisma.personPatientLink.create({ data: { personId: C.childPersonId, patientId: cPatient.id, facilityId: PUNE, status: "ACTIVE", method: "SELF_CREATED", linkedAt: new Date(), linkedByUserId: "gate" } });
  const cEnc = await prisma.encounter.create({ data: { patientId: cPatient.id, facilityId: PUNE, type: "OPD", status: "CLOSED", chiefComplaint: "gate", closedAt: new Date(), attendingStaffId: doctor.staffId } });
  await lab(cPatient.id, cEnc.id, "Hemoglobin", "11.4", new Date("2026-10-02T08:00:00Z"));
  // RAG Phase 6b: each person's AI is off until they turn it on (the child's by her guardian).
  for (const u of [P.userId, Q.userId, G.userId]) await decidePersonConsent({ userId: u, purpose: "AI_ASSISTANCE", decision: "GRANTED" });
  await guardianAiConsent(G, C.childPersonId);
  await drain();
  for (const p of [P.personId, Q.personId, G.personId, C.childPersonId]) await reindexPerson(p);
  // RAG Phase 7 (3b): Hindi is off until platform staff switch it on; P asks in Hindi (test setup, as ai-ask does).
  await enableAiLanguagesForTests(["hi"]);

  const timeline = (userId: string, patientId: string, language?: string) => askAi({ kind: "PATIENT", userId }, { mode: "HEALTH_TIMELINE", patientId, ...(language ? { language } : {}) });
  const docActor = { kind: "STAFF" as const, userId: doctor.userId, role: "DOCTOR" as const, facilityId: PUNE };

  // ── P1 ──
  const before = await personTokenBudget(P.personId);
  let hospitalRefused = false;
  try { await setOverride(await loadActorMemberships(hospitalAdmin.userId, "HOSPITAL_ADMIN"), { ...scope, key: PERSON_TOKEN_BUDGET_KEY, value: "1", reason: "not platform" }); } catch { hospitalRefused = true; }
  await setBudget(DEFAULT_PERSON_DAILY_TOKEN_BUDGET);
  const ledger = await prisma.configurationChange.count({ where: { key: PERSON_TOKEN_BUDGET_KEY, actorUserId: platform.id } });
  const audited = await prisma.auditEvent.count({ where: { type: "configuration.set", userId: platform.id } });
  report("P1: platform-only: a platform administrator sets the person budget (change ledger and audit log); a hospital/organisation administrator cannot; default 200,000",
    before === 200_000 && hospitalRefused && ledger >= 2 && audited >= 1, `default ${before}, ${ledger} ledger rows, ${audited} audit rows`);

  // ── P2 ──
  const p1 = await timeline(P.userId, P.pune, "hi");
  const usedP = await personTokensUsed(P.personId);
  const staffAsk = await askAi(docActor, { mode: "VISIT_BRIEF", patientId: P.pune });
  report("P2: under the budget a patient's request is answered and counted against their Person; the doctor's request about them is not",
    p1.outcome === "ANSWERED" && usedP > 0 && staffAsk.outcome === "ANSWERED" && (await personTokensUsed(P.personId)) === usedP, `${usedP} tokens`);

  // The proxy's request for the child, under the budget.
  const c1 = await timeline(G.userId, cPatient.id);
  const usedC = await personTokensUsed(C.childPersonId);
  const usedG = await personTokensUsed(G.personId);

  // The budget: what P and the child have used (the smaller), so both are at 100%; the guardian and Q have used none.
  const budget = Math.min(usedP, usedC);
  await setBudget(budget);

  // ── P3 ──
  const callsBefore = calls;
  const r3 = await refusal(timeline(P.userId, P.pune, "hi"));
  const row = await prisma.aiInteraction.findFirst({ where: { userId: P.userId }, orderBy: { createdAt: "desc" } });
  report("P3: at 100% a request that needs the model is refused (429 PERSON_TOKEN_BUDGET), its message in the patient's language, logged RATE_LIMITED, no provider call",
    r3?.code === "PERSON_TOKEN_BUDGET" && r3.detail === PERSON_TOKEN_BUDGET_MESSAGES.hi && calls === callsBefore && row?.outcome === "RATE_LIMITED" && row.inputTokens === 0, r3?.code ?? "not refused");

  // ── P4 ──
  await refusal(timeline(P.userId, P.pune));
  const events = await prisma.domainEventOutbox.findMany({ where: { eventType: "AiPersonTokenBudgetReached", aggregateId: P.personId } });
  const payload = (events[0]?.payload ?? {}) as Record<string, unknown>;
  report("P4: one AiPersonTokenBudgetReached event per person per 24 hours, counts only; a second refusal raises none",
    events.length === 1 && Object.keys(payload).sort().join(",") === "budget,level,personId,used,windowHours" && payload.level === 100 && payload.budget === budget
      && !/Hemoglobin|anaemia|Share /i.test(JSON.stringify(payload)), `${events.length} events`);

  // ── P5 ──
  const r5 = await refusal(timeline(G.userId, cPatient.id));
  const own = await timeline(G.userId, G.pune);
  report("P5: a proxy's requests count against the member: the child's budget refuses the guardian; the guardian's own record still answers",
    c1.outcome === "ANSWERED" && usedC > 0 && usedG === 0 && r5?.code === "PERSON_TOKEN_BUDGET" && own.outcome === "ANSWERED"
      && (await personTokensUsed(C.childPersonId)) === usedC,
    `child ${usedC}, guardian before ${usedG}, ${r5?.code ?? "not refused"} / own ${own.outcome}`);

  // ── P6 ──
  const urgent = await askAssistant({ kind: "PATIENT", userId: P.userId }, { message: "I have severe chest pain and can't breathe", page: "portal" }).catch((e: Error) => e);
  let noRecord: AskResult | Error | null = null;
  const hbDoc = await prisma.labResult.findFirst({ where: { labOrder: { patientId: P.pune } }, select: { id: true } });
  if (hbDoc) noRecord = await askAi({ kind: "PATIENT", userId: P.userId }, { mode: "EXPLAIN_REPORT", patientId: P.pune, documentId: hbDoc.id, question: "What does my vitamin B12 level mean?" }).catch((e) => e as Error);
  report("P6: answers that need no model are never blocked: the assistant's safety line; 'no record' before the model",
    !(urgent instanceof Error) && urgent.outcome === "REFUSED_SAFETY" && !!noRecord && !(noRecord instanceof Error) && noRecord.outcome === "NO_RECORD",
    `${urgent instanceof Error ? urgent.message : urgent.outcome} / ${noRecord instanceof Error ? (noRecord as AskError).code ?? noRecord.message : noRecord?.outcome}`);

  // ── P7 ──
  const r7 = await refusal(askAssistant({ kind: "PATIENT", userId: P.userId }, { message: "How do I book an appointment?", page: "portal" }));
  report("P7: the portal assistant is refused at 100% with the message in the patient's language", r7?.code === "PERSON_TOKEN_BUDGET" && r7.detail === PERSON_TOKEN_BUDGET_MESSAGES.hi, r7?.code ?? "not refused");

  // ── P8 ──
  const staffOver = await askAi(docActor, { mode: "VISIT_BRIEF", patientId: P.pune });
  const q = await timeline(Q.userId, Q.pune);
  report("P8: a staff request about an over-budget person and another person's request are untouched", staffOver.outcome === "ANSWERED" && q.outcome === "ANSWERED");

  await resetOverride(platformM, { ...scope, key: PERSON_TOKEN_BUDGET_KEY, reason: "person token budget gate done" });
  setRecordAnswerProviderForTest(null);
  await done();
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
