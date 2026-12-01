/**
 * RAG Phase 7, step 7.6 — no patient data in application logs, error messages or AI accounting rows. Synthetic
 * canaries: a patient's name, a clinical text, a phone number, an ABHA-like and an Aadhaar-like number (not
 * checksum-valid, and never stored: it only reaches a request the API refuses). This gate never prints a canary; CI
 * then scans the whole verify:all output for the canary marker (scripts/scan-phi-canaries.ts).
 *
 *   P1  everything the application printed in this process while answering, refusing and failing (AI record and
 *       knowledge Q&A, opening a citation, the portal assistant, the API error handler on a database error carrying a
 *       canary, a patient-experience section failing) holds no canary, phone, ABHA-like or Aadhaar-like number
 *   P2  the app server's own output over HTTP (an AI ask, a refused request with the canaries in its body, a 404)
 *       holds none, and no error response body echoes one
 *   P3  the AI accounting rows (interactions' plaintext columns, sources, read logs), the audit log and the event
 *       outbox hold none
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { registerAllConsumers } from "../src/lib/runner/consumers";
import { askAi } from "../src/lib/rag/ask";
import { askKnowledge } from "../src/lib/rag/knowledgeAsk";
import { chatGeneral } from "../src/lib/rag/assistant";
import { openSource } from "../src/lib/rag/sourceOpen";
import { setRecordAnswerProviderForTest } from "../src/lib/ai/record";
import { reindexPerson } from "../src/lib/rag/indexer";
import { withApiErrors } from "../src/lib/auth/rbac";
import { safeSection } from "../src/lib/patient/experience/section";
import { buildEvalFixture } from "./lib/ragEvalFixture";
import { loginAs, startServer } from "./lib/appServer";
import type { AiActor } from "../src/lib/rag/access";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}

/** What the application printed, captured (the gate's own report lines go around the capture). */
const captured: string[] = [];
const original = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
function capture(on: boolean) {
  for (const k of Object.keys(original) as (keyof typeof original)[]) {
    console[k] = on ? (...args: unknown[]) => { captured.push(args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}\n${a.stack}` : typeof a === "string" ? a : JSON.stringify(a))).join(" ")); } : original[k];
  }
}

async function main() {
  registerAllConsumers();
  setRecordAnswerProviderForTest(null);
  const fx = await buildEvalFixture(`phi${Date.now().toString(36)}`);
  const tag = fx.patientId.slice(-6).toUpperCase();
  // The canaries. One marker shared by the textual ones, for the CI scan of the whole run's output.
  const MARK = "PHICANARY";
  const NAME = `${MARK}NAME${tag} Ravindran`;
  const DX = `${MARK}DX${tag} Hodgkin lymphoma stage II`;
  const PHONE = `9${String(Date.now()).slice(-9)}`;
  const ABHA = `91-${tag.replace(/\D/g, "1").padEnd(4, "7").slice(0, 4)}-5678-9012`;
  const AADHAAR = `2345 6789 ${String(Date.now()).slice(-4)}`;
  const needles = [MARK, NAME, DX, PHONE, ABHA, AADHAAR.replace(/ /g, ""), AADHAAR];

  const personId = (await prisma.person.findFirstOrThrow({ where: { accounts: { some: { userId: (fx.actors.patient as { userId: string }).userId } } }, select: { id: true } })).id;
  await prisma.person.update({ where: { id: personId }, data: { displayName: NAME } });
  await prisma.patient.update({ where: { id: fx.patientId }, data: { fullName: NAME, phone: PHONE } });
  await prisma.problem.create({ data: { patientId: fx.patientId, diagnosis: DX, status: "ACTIVE" } });
  await reindexPerson(personId);
  const doctor = fx.actors.doctor as Extract<AiActor, { kind: "STAFF" }>;

  // ── P1 ── the application's own output in this process.
  capture(true);
  try {
    const a = await askAi(doctor, { mode: "CHART_QA", patientId: fx.patientId, question: `Does ${NAME} (phone ${PHONE}, ABHA ${ABHA}) have ${DX}?` });
    await askAi(fx.actors.patient, { mode: "PATIENT_QA", patientId: fx.patientId, question: `My ABHA is ${ABHA}. What does my record say about lymphoma?` });
    await askKnowledge(doctor, { question: `Lymphoma staging for ${NAME}?` });
    const ref = a.citations.find((c) => c.sourceRef)?.sourceRef;
    if (ref) await openSource(doctor, ref);
    await openSource(doctor, `missing-${tag}`).catch(() => undefined);
    await chatGeneral(fx.actors.patient as { kind: "PATIENT"; userId: string }, { message: `I am ${NAME}, phone ${PHONE}. Explain ${DX}.` }).catch(() => undefined);
    // The API error handler, on a database error whose message would print its arguments (the canaries).
    await withApiErrors(() => prisma.person.create({ data: { displayName: NAME, notAColumn: DX } as never }));
    await withApiErrors(async () => { throw new Error(`boom ${DX} ${PHONE}`); });
    await safeSection(async () => { throw new Error(`section ${NAME} ${AADHAAR}`); });
  } finally { capture(false); }
  const appOut = captured.join("\n");
  const inApp = needles.filter((n) => appOut.includes(n)).length;
  if (process.env.PHI_DEBUG) for (const l of captured) console.log("  DEBUG", needles.reduce((x, n) => x.split(n).join("<CANARY>"), l).slice(0, 200).replace(/\n/g, " | "));
  report("P1: the application's own output (answers, refusals, failures, the error handler) holds no canary", inApp === 0, `${captured.length} lines captured, ${inApp} canary kinds found`);

  // ── P2 ── over HTTP: the server's output and the error bodies.
  const { base, child, serverLog } = await startServer({}, { build: false });
  const bodies: string[] = [];
  try {
    const cookie = await loginAs(base, (await prisma.user.findUniqueOrThrow({ where: { id: doctor.userId }, select: { email: true } })).email, "x").catch(() => null);
    const post = (body: unknown) => fetch(`${base}/api/ai/ask`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
    for (const r of [
      await post({ mode: "CHART_QA", patientId: fx.patientId, question: `Does ${NAME} have ${DX}?` }),
      await post({ mode: "CHART_QA", patientId: fx.patientId, question: "x", aadhaar: AADHAAR, name: NAME, phone: PHONE }),
      await fetch(`${base}/api/ai/sources/missing-${tag}?n=${encodeURIComponent(DX)}`, { headers: cookie ? { cookie } : {} }),
    ]) bodies.push(await r.text());
  } finally { child.kill(); }
  const srv = serverLog();
  const inSrv = needles.filter((n) => srv.includes(n)).length;
  const errEcho = bodies.slice(1).filter((b) => needles.some((n) => b.includes(n))).length;
  report("P2: the app server's output and its error bodies hold no canary", inSrv === 0 && errEcho === 0, `${srv.length} chars of server output; ${inSrv} canary kinds in it; ${errEcho} error bodies echoing one`);

  // ── P3 ── accounting, audit and events: every text and JSON column, except the encrypted ones.
  const cols = await prisma.$queryRawUnsafe<{ table_name: string; column_name: string; data_type: string }[]>(`
    SELECT table_name, column_name, data_type FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name IN ('AiInteraction', 'AiInteractionSource', 'AiTextReadLog', 'AuditEvent', 'DomainEventOutbox', 'DomainEventDelivery')
      AND data_type IN ('text', 'character varying', 'jsonb', 'ARRAY') AND column_name NOT ILIKE '%ciphertext%'`);
  const found: string[] = [];
  for (const c of cols) for (const n of needles) {
    const r = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) n FROM "${c.table_name}" WHERE "${c.column_name}"::text LIKE '%' || $1 || '%'`, n);
    if (Number(r[0].n) > 0) found.push(`${c.table_name}.${c.column_name}`);
  }
  report("P3: AI accounting rows, the audit log and the event outbox hold no canary", found.length === 0, found.length ? [...new Set(found)].join(", ") : `${cols.length} columns searched`);

  setRecordAnswerProviderForTest(null);
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { capture(false); console.error(err instanceof Error ? err.name : "error"); await prisma.$disconnect(); process.exit(1); });
