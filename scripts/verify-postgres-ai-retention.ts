/**
 * RAG Phase 7, step 7.5 — the AI follows a person's account closure and its 30-day grace period
 * (src/lib/person/closure.ts purgeClosedPersons). Synthetic data, mock providers. (Text expiry and metadata after a
 * year: verify-postgres-ai-ask; a lapsed AI consent removing the index: verify-postgres-rag-indexer.)
 *
 *   R1  before: the person's own index (an upload), their own AI interactions and a doctor's about them all exist
 *   R2  within the grace period nothing AI-related is removed (they may reopen)
 *   R3  after it: the person-owned index (documents, chunks, embeddings) is gone
 *   R4  their own AI interactions are gone, with their sources and text-read logs
 *   R5  others' interactions about them keep metadata only: no question or answer text, no link to the person
 *   R6  the facility record's index rows stay (records retention) without the link to the person
 *   R7  their retrieval-cache rows are gone
 *   R8  nothing in any AI or RAG table (every text, JSON and array column: indexes, caches, read logs, interactions)
 *       still identifies the person: their id, logins, name or phone
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { createHash } from "node:crypto";
import { prisma } from "../src/lib/db";
import { registerAllConsumers } from "../src/lib/runner/consumers";
import { askAi } from "../src/lib/rag/ask";
import { setRecordAnswerProviderForTest } from "../src/lib/ai/record";
import { closePersonAccount, purgeClosedPersons, CLOSURE_GRACE_DAYS } from "../src/lib/person/closure";
import { buildEvalFixture } from "./lib/ragEvalFixture";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}

async function main() {
  registerAllConsumers();
  setRecordAnswerProviderForTest(null);
  const fx = await buildEvalFixture(`rt${Date.now().toString(36)}`);
  const P = fx.patientId;
  const patient = fx.actors.patient as { kind: "PATIENT"; userId: string };
  const personId = (await prisma.person.findFirstOrThrow({ where: { accounts: { some: { userId: patient.userId } } }, select: { id: true } })).id;
  const userIds = (await prisma.personAccount.findMany({ where: { personId }, select: { userId: true } })).map((a) => a.userId);
  const p0 = await prisma.person.findUniqueOrThrow({ where: { id: personId }, select: { displayName: true, contacts: { select: { value: true } } } });
  const identifying = [p0.displayName, ...p0.contacts.map((c) => c.value)].filter((x): x is string => !!x && x.length >= 6);
  await askAi(patient, { mode: "PATIENT_QA", patientId: P, question: "What creatinine did the outside report I uploaded show?" });
  await askAi(patient, { mode: "PATIENT_QA", patientId: P, question: "What is my hemoglobin?" });
  await askAi(fx.actors.doctor, { mode: "CHART_QA", patientId: P, question: "Latest hemoglobin?" });
  // A knowledge retrieval-cache row of theirs (patients' own questions never create one; this stands for a staff login of theirs).
  await prisma.aiRetrievalCache.create({ data: { keyHash: createHash("sha256").update(`rt-${personId}`).digest("hex"), organizationId: fx.organizationId, facilityId: fx.facilityId, userId: userIds[0], chunkIds: [], scores: [], topScore: 0, expiresAt: new Date(Date.now() + 3_600_000) } });

  const counts = async () => ({
    personIndex: await prisma.ragChunk.count({ where: { personId, ownerType: "PERSON" } }) + await prisma.ragDocument.count({ where: { personId, ownerType: "PERSON" } }) + await prisma.ragEmbedding.count({ where: { personId, ownerType: "PERSON" } }),
    own: await prisma.aiInteraction.count({ where: { userId: { in: userIds } } }),
    aboutLinked: await prisma.aiInteraction.count({ where: { personId, userId: { notIn: userIds } } }),
    facilityIndex: await prisma.ragChunk.count({ where: { patientId: P, ownerType: "FACILITY_PATIENT" } }),
  });
  const c0 = await counts();
  const ownIds = (await prisma.aiInteraction.findMany({ where: { userId: { in: userIds } }, select: { id: true } })).map((i) => i.id);
  report("R1: before: the person's own index, their own AI interactions and a doctor's about them exist",
    c0.personIndex > 0 && c0.own >= 2 && c0.aboutLinked >= 1 && c0.facilityIndex > 0, JSON.stringify(c0));

  await closePersonAccount(patient.userId, "CLOSE");
  await purgeClosedPersons({ now: new Date(Date.now() + (CLOSURE_GRACE_DAYS - 1) * 86_400_000) });
  const c1 = await counts();
  const early = { reads: await prisma.aiTextReadLog.count({ where: { interactionId: { in: ownIds } } }), cache: await prisma.aiRetrievalCache.count({ where: { userId: { in: userIds } } }), about: await prisma.aiInteraction.count({ where: { personId } }) };
  report("R2: within the grace period nothing AI-related is removed (index, own interactions, read logs, cache, links)",
    c1.personIndex === c0.personIndex && c1.own === c0.own && c1.aboutLinked === c0.aboutLinked && early.cache === 1 && early.about >= c0.aboutLinked, JSON.stringify({ ...c1, ...early }));

  const purged = await purgeClosedPersons({ now: new Date(Date.now() + (CLOSURE_GRACE_DAYS + 1) * 86_400_000) });
  const c2 = await counts();
  report("R3: after it: the person-owned index is gone", c2.personIndex === 0 && purged.purged >= 1, JSON.stringify({ ...c2, purged: purged.purged }));
  const sources = await prisma.aiInteractionSource.count({ where: { interactionId: { in: ownIds } } });
  const reads = await prisma.aiTextReadLog.count({ where: { interactionId: { in: ownIds } } });
  report("R4: their own AI interactions are gone, with sources and read logs", c2.own === 0 && sources === 0 && reads === 0, `${c2.own} / ${sources} / ${reads}`);
  const about = await prisma.aiInteraction.findMany({ where: { patientId: P, userId: { notIn: userIds } }, select: { personId: true, questionCiphertext: true, answerCiphertext: true } });
  report("R5: others' interactions about them keep metadata only (no text, no link to the person)",
    about.length >= 1 && about.every((a) => a.personId === null && a.questionCiphertext === null && a.answerCiphertext === null), `${about.length} rows`);
  const facilityLinked = await prisma.ragChunk.count({ where: { patientId: P, personId } });
  report("R6: the facility record's index rows stay, without the link to the person", c2.facilityIndex === c0.facilityIndex && facilityLinked === 0, `${c2.facilityIndex} kept, ${facilityLinked} linked`);
  const cache = await prisma.aiRetrievalCache.count({ where: { userId: { in: userIds } } });
  report("R7: their retrieval-cache rows are gone", cache === 0, String(cache));
  // R8: every text, JSON and array column of every AI and RAG table, searched for anything identifying the person.
  const person = await prisma.person.findUniqueOrThrow({ where: { id: personId }, select: { id: true } });
  const needles = [person.id, ...userIds, ...identifying];
  const cols = await prisma.$queryRawUnsafe<{ table_name: string; column_name: string; data_type: string }[]>(`
    SELECT table_name, column_name, data_type FROM information_schema.columns
    WHERE table_schema = 'public' AND (table_name LIKE 'Ai%' OR table_name LIKE 'Rag%') AND data_type IN ('text', 'character varying', 'jsonb', 'ARRAY')`);
  const found: string[] = [];
  for (const c of cols) {
    const expr = c.data_type === "text" || c.data_type === "character varying" ? `"${c.column_name}"` : `"${c.column_name}"::text`;
    for (const n of needles) {
      const r = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) n FROM "${c.table_name}" WHERE ${expr} ILIKE '%' || $1 || '%'`, n);
      if (Number(r[0].n) > 0) found.push(`${c.table_name}.${c.column_name}`);
    }
  }
  report("R8: nothing in any AI or RAG table, cache, log or index identifies the person (id, logins, name, phone), every text column searched",
    found.length === 0, found.length ? [...new Set(found)].join(", ") : `${cols.length} columns of ${new Set(cols.map((c) => c.table_name)).size} tables searched`);

  setRecordAnswerProviderForTest(null);
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
