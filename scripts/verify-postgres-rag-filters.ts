/**
 * RAG Phase 7, step 7.7 — the access filters tested directly, with crafted scopes, so that removing any one of them
 * fails a gate even where the resolver never builds a scope that needs it (defence in depth). Synthetic data.
 *
 *   F1  facility: a patient record at a facility outside the scope's facilities is never matched, even with its id in
 *       the scope's patient list
 *   F2  audience: a patient-facing scope never matches staff-only text, whatever its origin
 *   F3  origin: a verified-only scope never matches an imported value, whatever its audience
 *   F4  knowledge: a version past its expiry, not yet swept from the index, is never found
 *   F5  ownership shape: the database refuses a person-owned chunk carrying a patient id (so the owner-type filter on
 *       facility records has nothing to admit: an equivalent mutant, proven here)
 *   F6  sources: a scope narrowed to one source (one report) matches only that source's text
 *   F7  status: a withdrawn or superseded chunk of the patient's record is never matched
 *   F8  knowledge, organisation: another organisation's scope never finds this one's documents (even at its facility id)
 *   F9  knowledge, facility: another facility's scope finds only organisation-wide documents, never this facility's own
 *   F10 knowledge, access class: a billing-only scope finds only billing documents
 *   F11 readers: a staff segment admitting only imported values never reaches the structured-record readers
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { Prisma } from "@prisma/client";
import { prisma } from "../src/lib/db";
import { registerAllConsumers } from "../src/lib/runner/consumers";
import { scopeSql } from "../src/lib/rag/search";
import { searchKnowledge } from "../src/lib/rag/knowledgeSearch";
import { reindexPerson } from "../src/lib/rag/indexer";
import { registerPatientAccount } from "../src/lib/patient/selfRegistration";
import { readerSegments } from "../src/lib/rag/readers";
import { ALL_CATEGORIES, type RetrievalScope, type ScopeSegment } from "../src/lib/rag/scope";
import { buildEvalFixture } from "./lib/ragEvalFixture";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
type Row = { id: string; patientId: string | null; audience: string; origin: string; sourceId: string };
const matched = (scope: RetrievalScope) => prisma.$queryRaw<Row[]>(Prisma.sql`SELECT c."id", c."patientId", c."audience"::text, c."origin"::text, c."sourceId" FROM "RagChunk" c WHERE ${scopeSql(scope)}`);
const ALL_SENS = ["HIV", "MENTAL_HEALTH", "SUBSTANCE_USE", "REPRODUCTIVE_HEALTH", "SEXUAL_HEALTH"] as ScopeSegment["sensitive"];

async function main() {
  registerAllConsumers();
  const fx = await buildEvalFixture(`flt${Date.now().toString(36)}`);
  const P = fx.patientId, F = fx.facilityId;
  // A second patient at another facility, with an indexed record.
  const other = await prisma.facility.findFirstOrThrow({ where: { id: { not: F } }, select: { id: true } });
  const b = await registerPatientAccount({ facilityId: other.id, fullName: `Filter Other ${P.slice(-6)}`, email: `flt-b-${P.slice(-8)}@verify.aarogya`, passwordHash: "x", sex: "M", dob: new Date("1975-01-01") });
  if (b.status !== "LINKED_NEW") throw new Error("fixture: second patient");
  const bLink = await prisma.personPatientLink.findFirstOrThrow({ where: { person: { accounts: { some: { userId: b.userId } } }, status: "ACTIVE" }, select: { patientId: true, personId: true } });
  await prisma.person.update({ where: { id: bLink.personId }, data: { dataClassification: "SYNTHETIC" } });
  await prisma.problem.create({ data: { patientId: bLink.patientId, diagnosis: "Filter gate migraine", status: "ACTIVE" } });
  await reindexPerson(bLink.personId);
  const seg = (o: Partial<ScopeSegment>): ScopeSegment => ({ path: "TREATING", facility: { patientIds: [P], facilityIds: [F] }, categories: ALL_CATEGORIES, sensitive: ALL_SENS, audiences: ["STAFF_ONLY", "PATIENT_VISIBLE"], origins: ["VERIFIED", "IMPORTED"], ...o });

  // ── F1 ──
  const bChunks = await prisma.ragChunk.count({ where: { patientId: bLink.patientId } });
  const f1 = await matched({ segments: [seg({ facility: { patientIds: [P, bLink.patientId], facilityIds: [F] } })] });
  report("F1: a record at a facility outside the scope's facilities is never matched, even with its patient in the list", bChunks > 0 && !f1.some((r) => r.patientId === bLink.patientId) && f1.length > 0, `${bChunks} of its chunks exist; ${f1.length} matched, none of them`);

  // ── F2, F3 ──
  const staffOnly = await prisma.ragChunk.count({ where: { patientId: P, audience: "STAFF_ONLY" } });
  const imported = await prisma.ragChunk.count({ where: { patientId: P, origin: "IMPORTED" } });
  const f2 = await matched({ segments: [seg({ audiences: ["PATIENT_VISIBLE"] })] });
  report("F2: a patient-facing scope never matches staff-only text, whatever its origin", staffOnly > 0 && f2.length > 0 && f2.every((r) => r.audience === "PATIENT_VISIBLE"), `${staffOnly} staff-only chunks exist; ${f2.length} matched`);
  const f3 = await matched({ segments: [seg({ origins: ["VERIFIED"] })] });
  report("F3: a verified-only scope never matches an imported value, whatever its audience", imported > 0 && f3.length > 0 && f3.every((r) => r.origin === "VERIFIED"), `${imported} imported chunks exist; ${f3.length} matched`);

  // ── F4 ── the evaluation library's expired policy: in force once, its expiry past, not yet swept.
  const expiredDoc = fx.knowledge["K_VISITORS"];
  const expiredChunks = Number((await prisma.$queryRaw<{ n: bigint }[]>(Prisma.sql`SELECT count(*) n FROM "RagChunk" c JOIN "RagDocument" d ON d."id" = c."documentId" JOIN "KnowledgeDocumentVersion" v ON v."id" = d."knowledgeVersionId" WHERE c."status" = 'ACTIVE' AND v."documentId" = ${expiredDoc}`))[0].n);
  const hits = await searchKnowledge({ organizationId: fx.organizationId, facilityId: F, accessClasses: ["ALL_STAFF", "CLINICAL", "PHARMACY", "BILLING", "ADMIN"] }, "What is the visitor policy for visiting hours?");
  report("F4: a version past its expiry, still in the index, is never found", expiredChunks > 0 && !hits.some((h) => h.knowledgeDocumentId === expiredDoc), `${expiredChunks} of its chunks still indexed; ${hits.length} hits, none of them`);

  // ── F5 ──
  let refused = false;
  try {
    const any = await prisma.ragChunk.findFirstOrThrow({ where: { ownerType: "PERSON" }, select: { id: true } });
    await prisma.$executeRaw`UPDATE "RagChunk" SET "patientId" = ${P} WHERE "id" = ${any.id}`;
  } catch (e) { refused = /RagChunk_owner_check/.test(String(e)); }
  report("F5: the database refuses a person-owned chunk carrying a patient id (RagChunk_owner_check)", refused, refused ? "refused" : "ACCEPTED");

  // ── F6 ──
  const all = await matched({ segments: [seg({})] });
  const oneSource = all[0]?.sourceId;
  const f6 = oneSource ? await matched({ segments: [seg({ sourceIds: [oneSource] })] }) : [];
  report("F6: a scope narrowed to one source matches only that source", !!oneSource && new Set(all.map((r) => r.sourceId)).size > 1 && f6.length > 0 && f6.every((r) => r.sourceId === oneSource),
    `${new Set(all.map((r) => r.sourceId)).size} sources in the record; ${f6.length} matched`);

  // ── F7 ──
  const [w, sup] = [all[0]?.id, all[1]?.id];
  if (w && sup) {
    await prisma.ragChunk.update({ where: { id: w }, data: { status: "WITHDRAWN" } });
    await prisma.ragChunk.update({ where: { id: sup }, data: { status: "SUPERSEDED" } });
  }
  const f7 = await matched({ segments: [seg({})] });
  report("F7: a withdrawn or superseded chunk is never matched", !!w && !!sup && f7.length === all.length - 2 && !f7.some((r) => r.id === w || r.id === sup), `${all.length} before, ${f7.length} after`);

  // ── F8-F10 ── knowledge scopes.
  const CLASSES = ["ALL_STAFF", "CLINICAL", "PHARMACY", "BILLING", "ADMIN"] as const;
  const Q = "What is the policy and procedure for this?";
  const chunkInfo = async (ids: string[]) => new Map((await prisma.ragChunk.findMany({ where: { id: { in: ids } }, select: { id: true, organizationId: true, facilityId: true, accessClass: true } })).map((c) => [c.id, c]));
  const full = await searchKnowledge({ organizationId: fx.organizationId, facilityId: F, accessClasses: CLASSES }, Q);
  const fullInfo = await chunkInfo(full.map((h) => h.chunkId));
  const otherOrg = await searchKnowledge({ organizationId: "org_filter_gate_none", facilityId: F, accessClasses: CLASSES }, Q);
  report("F8: another organisation's scope never finds this organisation's documents (even at this facility id)", full.length > 0 && otherOrg.length === 0, `${full.length} found in scope; ${otherOrg.length} for the other organisation`);
  const otherFac = await searchKnowledge({ organizationId: fx.organizationId, facilityId: "fac_filter_gate_none", accessClasses: CLASSES }, Q);
  const otherFacInfo = await chunkInfo(otherFac.map((h) => h.chunkId));
  report("F9: another facility's scope finds only organisation-wide documents, never this facility's own",
    [...fullInfo.values()].some((c) => c.facilityId === F) && [...otherFacInfo.values()].every((c) => c.facilityId === null),
    `${[...fullInfo.values()].filter((c) => c.facilityId === F).length} facility-specific in scope; other facility: ${otherFac.length} hits, ${[...otherFacInfo.values()].filter((c) => c.facilityId !== null).length} facility-specific`);
  const billing = await searchKnowledge({ organizationId: fx.organizationId, facilityId: F, accessClasses: ["BILLING"] }, Q);
  const billingInfo = await chunkInfo(billing.map((h) => h.chunkId));
  report("F10: a billing-only scope finds only billing documents", [...fullInfo.values()].some((c) => c.accessClass !== "BILLING") && [...billingInfo.values()].every((c) => c.accessClass === "BILLING"),
    `${[...fullInfo.values()].filter((c) => c.accessClass !== "BILLING").length} non-billing in the full scope; billing-only: ${billing.length} hits`);

  // ── F11 ──
  const access = (origins: ScopeSegment["origins"]) => ({ audience: "STAFF", scope: { segments: [seg({ origins })] } }) as never;
  const verified = readerSegments(access(["VERIFIED"]), null).length, importedOnly = readerSegments(access(["IMPORTED"]), null).length;
  report("F11: a staff segment admitting only imported values never reaches the structured-record readers", verified === 1 && importedOnly === 0, `verified ${verified}, imported-only ${importedOnly}`);

  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
