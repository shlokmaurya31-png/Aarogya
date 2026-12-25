/**
 * Security wave 1 — an account's erasure deletes its stored objects reliably (retried, alerted) and is written to a
 * ledger that re-applies it after a backup restore.
 *
 *   L1  closing and purging an account: its stored upload is deleted, nothing waits in the queue, and a ledger entry
 *       records the erasure (person id, time, object count)
 *   L2  with the store refusing deletions: the object waits in the queue (never dropped); after 5 failed tries one
 *       audited alert (storage.deletionFailing, no reference in clear); once the store answers, the tick deletes it
 *   L3  after a "restore" brings the person back un-erased, replaying the exported ledger erases them again
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { getStorageAdapter, __resetStorageAdapterForTests, __setStorageAdapterForTests } from "../src/lib/storage";
import { registerPatientAccount } from "../src/lib/patient/selfRegistration";
import { closePersonAccount, purgeClosedPersons } from "../src/lib/person/closure";
import { drainObjectDeletions } from "../src/lib/storage/deletionQueue";
import { exportLedger, ledgerRef, replayErasures } from "../src/lib/person/erasureLedger";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const later = (days: number) => new Date(Date.now() + days * 86_400_000);

async function personWithUpload(n: number) {
  const reg = await registerPatientAccount({ facilityId: "fac-amc-pune", fullName: `Erasure ${n} ${tag}`, email: `er-${n}-${tag}@verify.aarogya`, passwordHash: "x", sex: "F", dob: new Date("1988-08-08") });
  if (reg.status !== "LINKED_NEW") throw new Error(reg.status);
  const personId = (await prisma.personAccount.findUniqueOrThrow({ where: { userId: reg.userId } })).personId;
  const stored = await getStorageAdapter().put({ bucket: "patient-uploads", bytes: PDF, contentType: "application/pdf", originalName: "erasure.pdf", scope: personId });
  await prisma.personDocument.create({ data: { personId, type: "LAB_REPORT", title: `Erasure ${n}`, storageRef: stored.storageRef, sha256: stored.sha256, uploadedByUserId: reg.userId } });
  return { userId: reg.userId, personId, ref: stored.storageRef };
}
const exists = async (ref: string) => getStorageAdapter().get(ref).then(() => true, () => false);

async function main() {
  // ── L1 ──
  const a = await personWithUpload(1);
  await closePersonAccount(a.userId, "CLOSE");
  await purgeClosedPersons({ now: later(31) });
  const ledgerA = await prisma.deletionLedgerEntry.findFirst({ where: { personId: a.personId } });
  const queuedA = await prisma.pendingObjectDeletion.count({ where: { storageRef: a.ref } });
  report("L1: purge deletes the upload, leaves nothing queued, and writes a ledger entry", !(await exists(a.ref)) && queuedA === 0 && !!ledgerA && ledgerA.objectCount >= 1 && ledgerA.kind === "PERSON_ERASURE", `object gone ${!(await exists(a.ref))}, queued ${queuedA}, ledger ${ledgerA?.objectCount}`);

  // ── L2 ──
  const b = await personWithUpload(2);
  const real = getStorageAdapter();
  const failing = Object.assign(Object.create(Object.getPrototypeOf(real)), real, { delete: async () => { throw new Error("store unavailable"); } });
  __setStorageAdapterForTests(failing);
  const t0 = new Date();
  await closePersonAccount(b.userId, "CLOSE");
  await purgeClosedPersons({ now: later(31) });
  for (let i = 1; i <= 5; i++) await drainObjectDeletions({ now: later(31 + i) });
  const row = await prisma.pendingObjectDeletion.findUnique({ where: { storageRef: b.ref } });
  const alerts = await prisma.auditEvent.findMany({ where: { type: "storage.deletionFailing", createdAt: { gte: t0 } }, select: { detail: true } });
  __resetStorageAdapterForTests();
  await drainObjectDeletions({ now: later(60) });
  const gone = !(await exists(b.ref)) && (await prisma.pendingObjectDeletion.count({ where: { storageRef: b.ref } })) === 0;
  report("L2: refused deletions wait in the queue; one alert after 5 tries (no reference in clear); deleted once the store answers",
    !!row && row.attempts >= 5 && alerts.length === 1 && !JSON.stringify(alerts).includes(b.ref) && gone, `attempts ${row?.attempts}, alerts ${alerts.length}, then deleted ${gone}`);

  // ── L3 ──
  const ledger = { entries: (await exportLedger()).entries.filter((e) => e.ref === ledgerRef(a.personId)) };
  await prisma.person.update({ where: { id: a.personId }, data: { purgedAt: null, status: "ACTIVE", displayName: `Restored ${tag}` } });
  const r = await replayErasures(ledger, later(90));
  const after = await prisma.person.findUniqueOrThrow({ where: { id: a.personId }, select: { purgedAt: true, displayName: true } });
  report("L3: after a restore brings the person back, replaying the ledger erases them again", r.replayed === 1 && !!after.purgedAt && after.displayName === "Closed account", `${JSON.stringify(r)}, purged ${!!after.purgedAt}`);

  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
