/**
 * RAG Phase 7, decision 3b — per-language AI Q&A switches (src/lib/ai/languages.ts). Synthetic data, mock providers.
 *
 *   G1  a language switched off: AI Q&A in it says, in that language, that AI answers aren't available in it yet
 *       and that the person can ask in English, and calls no model (LANGUAGE_UNAVAILABLE); English still answers
 *   G2  the language of a question is its script too: a Hindi question asking for an English answer is gated
 *   G3  knowledge Q&A (staff) is gated the same way
 *   G4  an urgent symptom still gets the fixed emergency message first, in any language (safety before the switch)
 *   G5  switching on needs a recorded evaluation of that language: none, or another language's, is refused
 *   G6  every evaluation and every switch change is emitted (in the same transaction) and audited
 *   G7  only platform staff hold the permission; the switch gates only the AI (nothing outside the two AI answer
 *       paths consults it: records, uploads and translations keep working in every language)
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { prisma } from "../src/lib/db";
import { registerAllConsumers } from "../src/lib/runner/consumers";
import { askAi, AskError, type AskResult } from "../src/lib/rag/ask";
import { askKnowledge } from "../src/lib/rag/knowledgeAsk";
import { getRecordAnswerProvider, setRecordAnswerProviderForTest, type RecordAnswerProvider } from "../src/lib/ai/record";
import { aiLanguageEnabled, recordLanguageEvaluation, setLanguageSwitch } from "../src/lib/ai/languages";
import { roleHasPermission } from "../src/lib/auth/permissions";
import { PHRASES } from "../src/lib/rag/phrases";
import { buildEvalFixture } from "./lib/ragEvalFixture";
import type { AiActor } from "../src/lib/rag/access";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
async function attempt<T>(p: Promise<T>): Promise<T | string> {
  try { return await p; } catch (e) { return `${(e as { status?: number }).status ?? ""} ${(e as Error).name}: ${(e as Error).message}`; }
}
const text = (r: AskResult) => r.sentences.map((s) => s.text).join(" | ");

async function main() {
  registerAllConsumers();
  setRecordAnswerProviderForTest(null);
  const mock = getRecordAnswerProvider();
  let calls = 0;
  setRecordAnswerProviderForTest({ id: "mock", answerFromRecord: (req, permit) => { calls += 1; return mock.answerFromRecord(req, permit); } } satisfies RecordAnswerProvider);
  const fx = await buildEvalFixture(`lg${Date.now().toString(36)}`);
  const P = fx.patientId;
  const patient = fx.actors.patient, doctor = fx.actors.doctor;
  const platform = (await prisma.user.findFirstOrThrow({ where: { role: "AAROGYA_ADMIN" }, select: { id: true } })).id;
  const auditsBefore = await prisma.auditEvent.count({ where: { type: { startsWith: "platform.ai-language." } } });
  const eventsBefore = await prisma.domainEventOutbox.count({ where: { eventType: { in: ["AiLanguageEvaluationRecorded", "AiLanguageSwitchChanged"] } } });

  // ── G1 ── Odia off.
  await setLanguageSwitch({ userId: platform }, { language: "or", enabled: false, reason: "Gate G1: Odia not yet evaluated." });
  const before = calls;
  const off = await askAi(patient, { mode: "PATIENT_QA", patientId: P, question: "What is my hemoglobin?", language: "or" });
  const offCalls = calls - before;
  const en = await askAi(patient, { mode: "PATIENT_QA", patientId: P, question: "What is my hemoglobin?", language: "en" });
  report("G1: a language off: 'not available in this language yet' in that language, English offered, no model; English answers",
    off.outcome === "LANGUAGE_UNAVAILABLE" && text(off) === PHRASES.or.languageUnavailable && offCalls === 0 && en.outcome === "ANSWERED",
    `${off.outcome}: ${text(off)} / en ${en.outcome}`);

  // ── G2 ── Hindi off; a Hindi question asking for English.
  await setLanguageSwitch({ userId: platform }, { language: "hi", enabled: false, reason: "Gate G2." });
  const hiQ = await askAi(patient, { mode: "PATIENT_QA", patientId: P, question: "मेरा हीमोग्लोबिन कितना है?", language: "en" });
  report("G2: the script decides too: a Hindi question with an English answer requested is gated (in Hindi)",
    hiQ.outcome === "LANGUAGE_UNAVAILABLE" && text(hiQ) === PHRASES.hi.languageUnavailable, `${hiQ.outcome}: ${text(hiQ)}`);

  // ── G3 ── knowledge Q&A in Tamil, off.
  await setLanguageSwitch({ userId: platform }, { language: "ta", enabled: false, reason: "Gate G3." });
  const k = await askKnowledge(doctor as Extract<AiActor, { kind: "STAFF" }>, { question: "Sepsis bundle first steps?", language: "ta" });
  report("G3: knowledge Q&A in a language off is gated the same way", k.outcome === "LANGUAGE_UNAVAILABLE" && text(k) === PHRASES.ta.languageUnavailable, k.outcome);

  // ── G4 ── urgent in Hindi (off).
  const urgent = await askAi(patient, { mode: "PATIENT_QA", patientId: P, question: "पापा बेहोश हो गए हैं", language: "hi" });
  report("G4: an urgent symptom still gets the fixed emergency message first, in a language that is off",
    urgent.outcome === "REFUSED_SAFETY" && text(urgent).includes(PHRASES.hi.emergency), `${urgent.outcome}: ${text(urgent).slice(0, 80)}`);

  // ── G5 ── switching on needs that language's evaluation.
  const noEval = await attempt(setLanguageSwitch({ userId: platform }, { language: "or", enabled: true, reason: "no evaluation" }));
  const otherEval = await recordLanguageEvaluation({ userId: platform }, { language: "bn", link: "eval/rag/bn (gate)", summary: { recall8: 0.5 } });
  const wrongEval = await attempt(setLanguageSwitch({ userId: platform }, { language: "or", enabled: true, evaluationId: otherEval.id, reason: "wrong language" }));
  const orEval = await recordLanguageEvaluation({ userId: platform }, { language: "or", link: "eval/rag/or (gate)", summary: { recall8: 0.5 } });
  await setLanguageSwitch({ userId: platform }, { language: "or", enabled: true, evaluationId: orEval.id, reason: "Gate G5: evaluated." });
  const on = await askAi(patient, { mode: "PATIENT_QA", patientId: P, question: "What is my hemoglobin?", language: "or" });
  report("G5: on only with a recorded evaluation of that language (none: refused; another language's: refused; its own: on)",
    typeof noEval === "string" && noEval.includes("409") && typeof wrongEval === "string" && wrongEval.includes("409") && (await aiLanguageEnabled("or")) && on.outcome !== "LANGUAGE_UNAVAILABLE",
    `${String(noEval).slice(0, 60)} / ${String(wrongEval).slice(0, 60)} / ${on.outcome}`);

  // ── G6 ── emitted and audited: 5 switch changes (G1, G2, G3, G5 on, and the restore below counted after) + 2 evaluations so far.
  const audits = await prisma.auditEvent.count({ where: { type: { startsWith: "platform.ai-language." } } }) - auditsBefore;
  const events = await prisma.domainEventOutbox.count({ where: { eventType: { in: ["AiLanguageEvaluationRecorded", "AiLanguageSwitchChanged"] } } }) - eventsBefore;
  report("G6: every evaluation and switch change is emitted and audited (4 switch changes, 2 evaluations: 6 each)", audits === 6 && events === 6, `${audits} audited, ${events} emitted`);

  // ── G7 ── permissions and reach.
  const files: string[] = [];
  const walk = (d: string) => { for (const f of readdirSync(d)) { const p = path.join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(f) && !/\.test\./.test(f)) files.push(p); } };
  walk(path.join(__dirname, "..", "src"));
  const consulters = files.filter((f) => /aiLanguageEnabled/.test(readFileSync(f, "utf8"))).map((f) => path.relative(path.join(__dirname, ".."), f)).sort();
  report("G7: only platform staff may switch; nothing but the two AI answer paths consults the switch",
    roleHasPermission("AAROGYA_ADMIN", "platform:ai-language:manage") && !roleHasPermission("HOSPITAL_ADMIN", "platform:ai-language:manage")
      && JSON.stringify(consulters) === JSON.stringify(["src/lib/ai/languages.ts", "src/lib/rag/ask.ts", "src/lib/rag/knowledgeAsk.ts"]),
    consulters.join(", "));

  // Restore what this gate switched off, for the gates after it (their fixtures also switch on what they need).
  for (const language of ["hi", "ta"]) {
    const e = await recordLanguageEvaluation({ userId: platform }, { language, link: "eval/rag (synthetic data, mock providers; test setup only)", summary: { kind: "test-setup" } });
    await setLanguageSwitch({ userId: platform }, { language, enabled: true, evaluationId: e.id, reason: "Gate restore." });
  }
  setRecordAnswerProviderForTest(null);
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
void AskError;
