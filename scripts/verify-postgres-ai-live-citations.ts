/**
 * RAG Phase 6a, Part 1c — live-state citations (src/lib/rag/sourceOpen.ts,
 * readers.ts rereadLive, opsAsk.ts rereadOps). A cited stock line, pending
 * order or current encounter opens through GET /api/ai/sources/:id as "live
 * value at hh:mm", read again at that moment, never the copy the answer saw;
 * its link (the screen that shows it) only for a viewer with that screen's
 * permission. Synthetic data at the Pune and Noida facilities, mock models.
 *
 *   L1  a pending lab order's citation opens live; once the result is
 *       released it says so (not the answer's stale "no result yet"); the
 *       chart link is there for a doctor (clinical:chart:read)
 *   L2  a pending imaging order's citation opens live
 *   L3  the current encounter's citation opens live, and shows its status now
 *   L4  someone who may not read the patient now gets 404 (another facility's
 *       doctor; billing staff), as for an id that doesn't exist
 *   L5  a stock line's citation opens live with the quantity now (changed
 *       after the answer), for a role with the stock screen's permission; a
 *       role without it gets 404
 *   L6  every live opening says when it was read (hh:mm IST) and carries no
 *       stored text of the answer
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { registerAllConsumers } from "../src/lib/runner/consumers";
import { askAi, AskError } from "../src/lib/rag/ask";
import { askOps } from "../src/lib/rag/opsAsk";
import { openSource, type OpenedSource } from "../src/lib/rag/sourceOpen";
import { setRecordAnswerProviderForTest } from "../src/lib/ai/record";
import { staffUser } from "./lib/knowledgeGate";
import { NOIDA, PUNE, reporter, sharer, staff, tag } from "./lib/shareFixture";
import type { AiActor } from "../src/lib/rag/access";

const { report, done } = reporter();
const LIVE = /^Live value at \d{2}:\d{2} IST/;

async function open(actor: AiActor, id: string | undefined): Promise<OpenedSource | string> {
  if (!id) return "no sourceRef";
  try { return await openSource(actor, id); } catch (err) { if (err instanceof AskError) return `${err.status} ${err.code}`; throw err; }
}
const txt = (o: OpenedSource | string) => (typeof o === "string" ? o : `${o.title} | ${o.text}`);

async function main() {
  registerAllConsumers();
  setRecordAnswerProviderForTest(null);
  const doc = await staff(PUNE, "DOCTOR");
  const noidaDoc = await staff(NOIDA, "DOCTOR");
  const doctor: AiActor = { kind: "STAFF", userId: doc.userId, role: "DOCTOR", facilityId: PUNE };
  const other: AiActor = { kind: "STAFF", userId: noidaDoc.userId, role: "DOCTOR", facilityId: NOIDA };
  const bill = await staffUser(`live-billing-${tag}@verify.aarogya`, "BILLING_STAFF", PUNE);
  const billing: AiActor = { kind: "STAFF", userId: bill.userId, role: "BILLING_STAFF", facilityId: PUNE };
  const ph = await staffUser(`live-pharm-${tag}@verify.aarogya`, "PHARMACIST", PUNE);
  const pharmacist: AiActor = { kind: "STAFF", userId: ph.userId, role: "PHARMACIST", facilityId: PUNE };

  const P = await sharer();
  await prisma.encounter.update({ where: { id: P.punEnc }, data: { attendingStaffId: doc.staffId } });
  const labOrder = await prisma.labOrder.create({ data: { encounterId: P.punEnc, patientId: P.pune, testName: `Lipid profile ${tag}`, category: "Biochemistry", orderedByStaffId: doc.staffId, status: "ORDERED" } });
  const imgOrder = await prisma.imagingOrder.create({ data: { encounterId: P.punEnc, patientId: P.pune, modality: "USG", studyDescription: `USG abdomen ${tag}`, orderedByStaffId: doc.staffId } });

  const cite = async (question: string, sourceType: string) => {
    const r = await askAi(doctor, { mode: "CHART_QA", patientId: P.pune, question });
    return r.citations.find((c) => c.sourceType === sourceType)?.sourceRef;
  };

  // ── L1 ──
  // One "pending" answer cites both orders (the orders reader reads lab and imaging orders together).
  const pending = await askAi(doctor, { mode: "CHART_QA", patientId: P.pune, question: "Which tests and scans are still pending?" });
  const labRef = pending.citations.find((c) => c.sourceType === "LAB_ORDER")?.sourceRef;
  const imgRef = pending.citations.find((c) => c.sourceType === "IMAGING_ORDER")?.sourceRef;
  const before = await open(doctor, labRef);
  await prisma.labResult.create({ data: { labOrderId: labOrder.id, value: "180", unit: "mg/dL", status: "VERIFIED", resultedAt: new Date() } });
  await prisma.labOrder.update({ where: { id: labOrder.id }, data: { status: "RESULTED" } });
  const after = await open(doctor, labRef);
  report("L1: a pending lab order's citation opens live; after the result is released it says so, not the answer's copy; the chart link for a doctor",
    typeof before !== "string" && LIVE.test(before.title) && /no released result yet/.test(before.text)
      && typeof after !== "string" && LIVE.test(after.title) && /resulted now; a result has been released/.test(after.text) && !!after.link && after.link.includes(P.pune) && !!after.live,
    `${txt(before)} → ${txt(after)}`);

  // ── L2 ──
  const img = await open(doctor, imgRef);
  report("L2: a pending imaging order's citation opens live", typeof img !== "string" && LIVE.test(img.title) && img.text.includes(`USG abdomen ${tag}`) && /no released report yet/.test(img.text), txt(img));
  void imgOrder;

  // ── L3 ──
  const encRef = await cite("What is the current encounter?", "ENCOUNTER");
  const enc1 = await open(doctor, encRef);
  await prisma.encounter.update({ where: { id: P.punEnc }, data: { status: "INVESTIGATING" } });
  const enc2 = await open(doctor, encRef);
  report("L3: the current encounter's citation opens live, with its status now",
    typeof enc1 !== "string" && /in consultation now/.test(enc1.text) && typeof enc2 !== "string" && /investigating now/.test(enc2.text) && LIVE.test(enc2.title), `${txt(enc1)} → ${txt(enc2)}`);

  // ── L4 ──
  const refused = [await open(other, labRef), await open(billing, labRef), await open(other, encRef)];
  report("L4: someone who may not read the patient now gets 404 (another facility's doctor; billing staff)", refused.every((x) => x === "404 NOT_FOUND"), refused.map(txt).join("; "));

  // ── L5 ──
  const item = await prisma.item.create({ data: { facilityId: PUNE, sku: `LIVE-${tag}`, name: `Livegauze ${tag}`, category: "CONSUMABLE", baseUnit: "PIECE" } });
  const loc = await prisma.stockLocation.create({ data: { facilityId: PUNE, name: `Live store ${tag}`, type: "STORE" } });
  const lot = await prisma.itemLot.create({ data: { itemId: item.id, facilityId: PUNE, lotNumber: `L-${tag}` } });
  const bal = await prisma.stockBalance.create({ data: { facilityId: PUNE, itemId: item.id, lotId: lot.id, locationId: loc.id, onHandQty: 40, reservedQty: 5 } });
  const stock = await askOps(pharmacist as Extract<AiActor, { kind: "STAFF" }>, { question: `How much Livegauze ${tag} is in stock?` });
  const stockRef = stock.citations[0]?.sourceRef;
  await prisma.stockBalance.update({ where: { id: bal.id }, data: { onHandQty: 60 } });
  const s1 = await open(pharmacist, stockRef);
  const s2 = await open(doctor, stockRef);
  report("L5: a stock line's citation opens live with the quantity now, for a role with the stock screen's permission; 404 without it",
    stock.sentences.some((x) => x.text.includes("35 piece usable")) && typeof s1 !== "string" && LIVE.test(s1.title) && s1.text.includes("55 piece usable") && s1.link === "/hospital-os/inventory" && s2 === "404 NOT_FOUND",
    `${stock.sentences.map((x) => x.text).join(" ")} → ${txt(s1)}; doctor: ${txt(s2)}`);

  // ── L6 ──
  const opened = [before, after, img, enc1, enc2, s1].filter((x): x is OpenedSource => typeof x !== "string");
  report("L6: every live opening says when it was read (hh:mm IST)", opened.length === 6 && opened.every((o) => LIVE.test(o.title) && /^\d{2}:\d{2} IST$/.test(o.live?.at ?? "")), `${opened.length} opened`);

  setRecordAnswerProviderForTest(null);
  await done();
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
