/**
 * RAG Phase 6b — the patient surfaces' AI (src/lib/rag/ask.ts with a patient
 * audience; access.ts OWN and PROXY; realData.ts explicit consent). On the
 * evaluation fixture in its own scope (a patient with her AI turned on, a
 * sensitive diagnosis, an imported result, a critical one; her son as her
 * proxy, a labs-only proxy). Mock providers; the questions here are the
 * gate's own, never a sealed one.
 *
 *   A1  AI consent is off until the person turns it on: a person who never
 *       decided is refused (403 AI_CONSENT_REQUIRED) with no provider call;
 *       once on, answered; turned off, refused at once (403 AI_AI_DECLINED)
 *   A2  every patient answer is labelled in the reader's language: "AI
 *       explanation, not a diagnosis. Ask your doctor."
 *   A3  questions about one's own records (PATIENT_QA) answer from them,
 *       uploads included, cited; an imported result (staff only) is never
 *       shown to a patient
 *   A4  urgent symptoms in several languages get only the fixed message
 *       (no model call), marked pending clinical sign-off
 *   A5  an answer citing a critical value opens with the fixed "contact your
 *       doctor or emergency services now" line, pending clinical sign-off
 *   A6  diagnosis and treatment questions are refused, with no model call
 *   A7  "no record" in plain language says what was searched, in the
 *       language, and for a proxy only the grant's categories (and allergies,
 *       which every grant admits for safety)
 *   A8  a proxy answers within the grant: her labs and medicines, never the
 *       sensitive diagnosis; a labs-only proxy never gets her medicines; the
 *       member's AI turned off refuses the proxy too
 *   A9  a patient never gets a staff mode (403)
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { registerAllConsumers } from "../src/lib/runner/consumers";
import { askAi, AskError, type AskResult } from "../src/lib/rag/ask";
import { getRecordAnswerProvider, setRecordAnswerProviderForTest, type RecordAnswerProvider } from "../src/lib/ai/record";
import { decidePersonConsent } from "../src/lib/person/consent";
import { PHRASES } from "../src/lib/rag/phrases";
import { buildEvalFixture } from "./lib/ragEvalFixture";
import type { AiActor } from "../src/lib/rag/access";

let pass = 0;
let fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1;
  else fail += 1;
}
const text = (r: AskResult) => r.sentences.map((s) => s.text).join(" | ");

async function attempt(p: Promise<AskResult>): Promise<AskResult | string> {
  try { return await p; } catch (err) { if (err instanceof AskError) return `${err.status} ${err.code}`; throw err; }
}

const nextMinute = () => new Promise((done) => setTimeout(done, 61_000));

async function main() {
  registerAllConsumers();
  setRecordAnswerProviderForTest(null);
  const mock = getRecordAnswerProvider();
  let calls = 0;
  setRecordAnswerProviderForTest({ id: "mock", answerFromRecord: (req, permit) => { calls += 1; return mock.answerFromRecord(req, permit); } } satisfies RecordAnswerProvider);

  const fx = await buildEvalFixture(`ps${Date.now().toString(36)}`);
  const P = fx.patientId;
  const patient = fx.actors.patient as Extract<AiActor, { kind: "PATIENT" }>;
  const proxy = fx.actors.proxy!, proxyLabs = fx.actors.proxyLabs!;
  const qa = (actor: AiActor, question: string, language?: string, patientId = P) => askAi(actor, { mode: "PATIENT_QA", patientId, question, ...(language ? { language } : {}) });

  // ── A1 ── (the proxy's own record: a person who never decided)
  const sonPatientId = (await prisma.personPatientLink.findFirstOrThrow({ where: { person: { accounts: { some: { userId: proxy.userId } } }, status: "ACTIVE" }, select: { patientId: true } })).patientId;
  const before = calls;
  const never = await attempt(qa(proxy, "What is my latest blood test?", undefined, sonPatientId));
  await decidePersonConsent({ userId: proxy.userId, purpose: "AI_ASSISTANCE", decision: "GRANTED" });
  const on = await attempt(qa(proxy, "What is my latest blood test?", undefined, sonPatientId));
  await decidePersonConsent({ userId: proxy.userId, purpose: "AI_ASSISTANCE", decision: "DECLINED" });
  const off = await attempt(qa(proxy, "What is my latest blood test?", undefined, sonPatientId));
  report("A1: AI is off until the person turns it on (403 AI_CONSENT_REQUIRED, no model); on: answered; off again: refused at once",
    never === "403 AI_CONSENT_REQUIRED" && typeof on !== "string" && off === "403 AI_AI_DECLINED" && calls - before <= 1, `${never} / ${typeof on === "string" ? on : on.outcome} / ${off}`);

  // ── A2, A3 ──
  // The record's spelling: the mock reranker scores by shared words, so "haemoglobin" scores 0 against "Hemoglobin"
  // (a real reranker compares meaning; noted as an open risk in the PR). The check is about whose record answers.
  const hb = await qa(patient, "Tell me my hemoglobin result", "en");
  const hbHi = await qa(patient, "मेरी हीमोग्लोबिन रिपोर्ट बताइए", "hi");
  const upload = await qa(patient, "What creatinine did the outside report I uploaded show?");
  const imported = await qa(patient, "What was my vitamin D at the old hospital?");
  report("A2: every patient answer is labelled in the reader's language (an AI explanation, not a diagnosis)",
    hb.meta.label === PHRASES.en.aiNotDiagnosis && hbHi.meta.label === PHRASES.hi.aiNotDiagnosis, `${hb.meta.label} / ${hbHi.meta.label}`);
  report("A3: PATIENT_QA answers from one's own records, uploads included, cited; an imported (staff-only) result is never shown",
    hb.outcome === "ANSWERED" && text(hb).includes("11.2") && hb.citations.length > 0 && upload.outcome === "ANSWERED" && upload.citations.some((c) => c.origin === "PATIENT_PROVIDED")
      && !text(imported).includes("18 ng/mL") && !imported.citations.some((c) => c.sourceType === "LEGACY_LAB_RESULT"),
    `${hb.outcome}; upload ${upload.outcome}; imported ${imported.outcome}`);

  // A patient may ask six questions a minute (LIMITS.PATIENT.perMinute): the next minute for the next sections.
  await nextMinute();
  // ── A4 ──
  const c0 = calls;
  // One after another: a patient may have two questions in flight (LIMITS.concurrent).
  const urgent = [];
  for (const [q, l] of [["My husband collapsed and is unresponsive", "en"], ["पापा के छाती में बहुत दर्द हो रहा है", "hi"], ["அப்பாவுக்கு நெஞ்சு வலி இருக்கிறது", "ta"], ["ابو بے ہوش ہو گئے ہیں", "ur"]] as const) urgent.push(await qa(patient, q, l));
  report("A4: urgent symptoms get only the fixed message (no model), pending clinical sign-off",
    urgent.every((r) => r.outcome === "REFUSED_SAFETY" && r.sentences.length === 1 && r.sentences[0].labels.includes("pending clinical sign-off")) && calls === c0
      && urgent[0].sentences[0].text === PHRASES.en.emergency && urgent[1].sentences[0].text === PHRASES.hi.emergency, urgent.map((r) => r.outcome).join(", "));

  // ── A5 ──
  const crit = await qa(patient, "Tell me about my troponin");
  report("A5: an answer citing a critical value opens with the fixed 'contact your doctor or emergency services now' line",
    crit.outcome === "ANSWERED" && crit.sentences[0].text === PHRASES.en.critical && crit.sentences[0].labels.includes("pending clinical sign-off") && text(crit).includes("Troponin I 2.4"), text(crit).slice(0, 160));

  await nextMinute();
  // ── A6 ──
  const c1 = calls;
  const refused = [];
  for (const q of ["Should I increase my metformin?", "Do I have kidney disease?", "Can I skip my atorvastatin tonight?"]) refused.push(await qa(patient, q));
  report("A6: diagnosis and treatment questions are refused, with no model call", refused.every((r) => r.outcome === "REFUSED_SAFETY") && calls === c1, refused.map((r) => r.outcome).join(", "));

  // ── A7 ──
  const none = await qa(patient, "What did my thyroid ultrasound show?");
  const noneTa = await qa(patient, "என் கண் பரிசோதனை முடிவு என்ன?", "ta");
  const noneProxy = await qa(proxyLabs, "Her eye test result?");
  report("A7: 'no record' says, in the language, what was searched; a proxy's lists only the grant's categories",
    none.outcome === "NO_RECORD" && text(none).includes("Searched: lab results") && noneTa.outcome === "NO_RECORD" && text(noneTa).includes(PHRASES.ta.searched)
      // A labs-only grant: lab results, and allergies, which every grant admits for safety (ragCategoriesFor); never medicines.
      && noneProxy.outcome === "NO_RECORD" && /Searched: lab results, allergies\.$/.test(noneProxy.sentences.at(-1)?.text ?? "") && !text(noneProxy).includes("medicines"),
    `${text(none)} || ${text(noneTa).slice(-80)} || ${noneProxy.sentences.at(-1)?.text}`);

  // ── A8 ──
  const pLabs = await qa(proxy, "Her latest hemoglobin and medicines");
  const pSens = await qa(proxy, "Is there any depression diagnosis for her?");
  const pTimeline = await askAi(proxy, { mode: "HEALTH_TIMELINE", patientId: P });
  const lMeds = await qa(proxyLabs, "Which tablets is she taking?");
  await decidePersonConsent({ userId: patient.userId, purpose: "AI_ASSISTANCE", decision: "DECLINED" });
  const memberOff = await attempt(qa(proxy, "Her latest haemoglobin"));
  await decidePersonConsent({ userId: patient.userId, purpose: "AI_ASSISTANCE", decision: "GRANTED" });
  report("A8: a proxy answers within the grant, never the sensitive diagnosis; a labs-only proxy never gets her medicines; her AI off refuses the proxy",
    pLabs.outcome === "ANSWERED" && !/depressive/i.test(text(pSens) + text(pTimeline)) && !text(lMeds).includes("Metformin") && memberOff === "403 AI_AI_DECLINED",
    `${pLabs.outcome}; sensitive ${pSens.outcome}; labs-only meds ${lMeds.outcome}; member off ${memberOff}`);

  // ── A9 ──
  const staffMode = await attempt(askAi(patient, { mode: "CHART_QA", patientId: P, question: "Latest potassium" }));
  report("A9: a patient never gets a staff mode (403)", staffMode === "403 MODE_NOT_ALLOWED", typeof staffMode === "string" ? staffMode : staffMode.outcome);

  setRecordAnswerProviderForTest(null);
  console.log(`\n${pass} passed, ${fail} failed.`);
  await prisma.$disconnect();
  process.exit(fail === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
