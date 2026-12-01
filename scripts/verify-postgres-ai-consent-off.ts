/**
 * RAG Phase 7, decision 3c — a person's AI consent turned off. Synthetic data, mock providers.
 *
 *   C1  staff (the treating doctor) asking about her: 404 NOT_FOUND, exactly as for a patient they can't see (C2)
 *   C2  …indistinguishable: the same status, code and no message as an unknown patient
 *   C3  her own request: 403 AI_AI_DECLINED with, in her language, how to turn AI back on (English and Hindi)
 *   C4  the portal assistant, her own: the same 403 and message
 *   C5  a proxy acting for her: the plain 403 (only she can turn it back on)
 *   C6  turned back on: answered again at once
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { registerAllConsumers } from "../src/lib/runner/consumers";
import { askAi, AskError } from "../src/lib/rag/ask";
import { chatGeneral } from "../src/lib/rag/assistant";
import { setRecordAnswerProviderForTest } from "../src/lib/ai/record";
import { decidePersonConsent } from "../src/lib/person/consent";
import { PHRASES } from "../src/lib/rag/phrases";
import { buildEvalFixture } from "./lib/ragEvalFixture";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
type Refusal = { status: number; code: string; detail?: string } | string;
async function refusal(p: Promise<unknown>): Promise<Refusal> {
  try { const r = await p as { outcome?: string }; return `answered: ${r?.outcome ?? "?"}`; } catch (e) { if (e instanceof AskError) return { status: e.status, code: e.code, detail: e.detail }; throw e; }
}
const show = (r: Refusal) => (typeof r === "string" ? r : `${r.status} ${r.code}${r.detail ? `: ${r.detail}` : ""}`);

async function main() {
  registerAllConsumers();
  setRecordAnswerProviderForTest(null);
  const fx = await buildEvalFixture(`co${Date.now().toString(36)}`);
  const P = fx.patientId;
  const patient = fx.actors.patient as { kind: "PATIENT"; userId: string };
  const doctor = fx.actors.doctor;
  await decidePersonConsent({ userId: patient.userId, purpose: "AI_ASSISTANCE", decision: "DECLINED" });

  // ── C1, C2 ──
  const staff = await refusal(askAi(doctor, { mode: "CHART_QA", patientId: P, question: "Latest hemoglobin?" }));
  const unknown = await refusal(askAi(doctor, { mode: "CHART_QA", patientId: "no-such-patient", question: "Latest hemoglobin?" }));
  report("C1: staff asking about a person whose AI is off: 404 NOT_FOUND", typeof staff !== "string" && staff.status === 404 && staff.code === "NOT_FOUND", show(staff));
  report("C2: …the same as a patient they can't see (status, code, no message)", JSON.stringify(staff) === JSON.stringify(unknown), `${show(staff)} / ${show(unknown)}`);

  // ── C3 ──
  const ownEn = await refusal(askAi(patient, { mode: "PATIENT_QA", patientId: P, question: "What is my hemoglobin?", language: "en" }));
  const ownHi = await refusal(askAi(patient, { mode: "PATIENT_QA", patientId: P, question: "What is my hemoglobin?", language: "hi" }));
  report("C3: her own request: 403 with how to turn AI back on, in her language",
    typeof ownEn !== "string" && ownEn.status === 403 && ownEn.code === "AI_AI_DECLINED" && ownEn.detail === PHRASES.en.consentOff
      && typeof ownHi !== "string" && ownHi.status === 403 && ownHi.detail === PHRASES.hi.consentOff, `${show(ownEn)} / ${show(ownHi)}`);

  // ── C4 ──
  const chat = await refusal(chatGeneral(patient, { message: "What can you do?" }));
  const lang = (await prisma.person.findFirstOrThrow({ where: { accounts: { some: { userId: patient.userId } } }, select: { preferredLanguage: true } })).preferredLanguage;
  report("C4: the portal assistant, her own: the same 403 and message", typeof chat !== "string" && chat.status === 403 && chat.detail === PHRASES[lang]?.consentOff, show(chat));

  // ── C5 ──
  const proxy = fx.actors.proxy!;
  const byProxy = await refusal(askAi(proxy, { mode: "PATIENT_QA", patientId: P, question: "Her latest hemoglobin?" }));
  report("C5: a proxy acting for her: the plain 403 (only she can turn it back on)", typeof byProxy !== "string" && byProxy.status === 403 && !byProxy.detail, show(byProxy));

  // ── C6 ──
  await decidePersonConsent({ userId: patient.userId, purpose: "AI_ASSISTANCE", decision: "GRANTED" });
  const back = await refusal(askAi(patient, { mode: "PATIENT_QA", patientId: P, question: "What is my hemoglobin?", language: "en" }));
  report("C6: turned back on: answered again at once", back === "answered: ANSWERED", show(back));

  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
