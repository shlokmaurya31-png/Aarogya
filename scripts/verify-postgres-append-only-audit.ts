/**
 * Security wave 1 — the audit trail and the person access log are append-only in the database; closure keeps a
 * tombstone; the app's role has no DDL rights.
 *
 *   A1  AuditEvent: an update, a delete and a truncate are refused; deleting a referenced user still works (its link
 *       becomes NULL, nothing else changes)
 *   A2  PersonAccessLogEntry: changing an entry, deleting it and truncating are refused; a merge's re-pointing of an
 *       entry to another person is allowed
 *   A3  closing an account erases its access history and keeps a tombstone: the counts by kind and the dates, nothing
 *       that identifies anyone
 *   A4  the app role (aarogya_app) can read and insert, can't create a table, and is refused an AuditEvent update too
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { registerPatientAccount } from "../src/lib/patient/selfRegistration";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const refused = async (sql: string) => prisma.$executeRawUnsafe(sql).then(() => false, () => true);

async function main() {
  // ── A1 ──
  const u = await prisma.user.create({ data: { email: `aoa-${tag}@verify.aarogya`, passwordHash: "x", role: "PATIENT", displayName: "Append only" } });
  const ev = await prisma.auditEvent.create({ data: { type: "gate.appendOnly", userId: u.id, detail: { tag } } });
  const a1 = [await refused(`UPDATE "AuditEvent" SET "type" = 'changed' WHERE id = '${ev.id}'`), await refused(`DELETE FROM "AuditEvent" WHERE id = '${ev.id}'`), await refused(`TRUNCATE "AuditEvent"`)];
  await prisma.user.delete({ where: { id: u.id } }).catch(() => undefined);
  const after = await prisma.auditEvent.findUnique({ where: { id: ev.id } });
  report("A1: AuditEvent refuses update, delete and truncate; a deleted user only clears its link", a1.every(Boolean) && !!after && after.userId === null && after.type === "gate.appendOnly", `${a1.join("/")}, after ${after?.userId ?? "null"}/${after?.type}`);

  // ── A2 ──
  const reg = await registerPatientAccount({ facilityId: "fac-amc-pune", fullName: `Append Gate ${tag}`, email: `aoa-p-${tag}@verify.aarogya`, passwordHash: "x", sex: "F", dob: new Date("1990-02-02") });
  if (reg.status !== "LINKED_NEW") throw new Error(reg.status);
  const personId = (await prisma.personAccount.findUniqueOrThrow({ where: { userId: reg.userId } })).personId;
  const other = await prisma.person.create({ data: { displayName: `Merge target ${tag}` } });
  const entry = await prisma.personAccessLogEntry.create({ data: { personId, kind: "RECORD_ACCESSED", detail: { via: "TREATING", surface: "CONSULT_VIEW" } } });
  const a2 = [await refused(`UPDATE "PersonAccessLogEntry" SET "detail" = '{}' WHERE id = '${entry.id}'`), await refused(`DELETE FROM "PersonAccessLogEntry" WHERE id = '${entry.id}'`), await refused(`TRUNCATE "PersonAccessLogEntry"`)];
  const repoint = await prisma.personAccessLogEntry.update({ where: { id: entry.id }, data: { personId: other.id } }).then(() => true, () => false);
  await prisma.personAccessLogEntry.update({ where: { id: entry.id }, data: { personId } }).catch(() => undefined);
  report("A2: PersonAccessLogEntry refuses changes, deletes and truncation; a merge's re-pointing is allowed", a2.every(Boolean) && repoint, `${a2.join("/")}, re-point ${repoint}`);

  // ── A3 ──
  await prisma.personAccessLogEntry.create({ data: { personId, kind: "CONSENT_DECIDED", detail: {} } });
  const { closePersonAccount, purgeClosedPersons } = await import("../src/lib/person/closure");
  await closePersonAccount(reg.userId, "CLOSE");
  const t0 = new Date();
  await purgeClosedPersons({ now: new Date(Date.now() + 31 * 86_400_000) });
  const left = await prisma.personAccessLogEntry.count({ where: { personId } });
  const stone = await prisma.accessHistoryTombstone.findFirst({ where: { closedAt: { gte: t0 } }, orderBy: { closedAt: "desc" } });
  const cols = (await prisma.$queryRaw<{ c: string }[]>`SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'AccessHistoryTombstone' ORDER BY 1`).map((x) => x.c).join(",");
  const kinds = (stone?.kinds ?? {}) as Record<string, number>;
  report("A3: closure erases the access history and keeps a tombstone of counts and dates only",
    left === 0 && !!stone && stone.entries >= 2 && kinds.RECORD_ACCESSED >= 1 && kinds.CONSENT_DECIDED >= 1 && cols === "closedAt,entries,firstAt,id,kinds,lastAt", `left ${left}, tombstone ${JSON.stringify(stone?.kinds)}, columns ${cols}`);

  // ── A4 ──
  const role = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) n FROM pg_roles WHERE rolname = 'aarogya_app'`;
  let a4 = "no role";
  if (Number(role[0].n) === 1) {
    const asApp = async (sql: string) => prisma.$transaction(async (tx) => { await tx.$executeRawUnsafe("SET LOCAL ROLE aarogya_app"); return tx.$queryRawUnsafe(sql); }).then(() => true, () => false);
    const reads = await asApp(`SELECT count(*) FROM "AuditEvent"`);
    const inserts = await asApp(`INSERT INTO "AuditEvent" (id, type, "createdAt") VALUES ('aoa-${tag}', 'gate.appRole', now()) RETURNING id`);
    const ddl = await asApp(`CREATE TABLE "aoa_${tag}" (id int)`);
    const upd = await asApp(`UPDATE "AuditEvent" SET type = 'x' WHERE id = '${ev.id}' RETURNING id`);
    a4 = `reads ${reads}, inserts ${inserts}, create table ${ddl}, audit update ${upd}`;
    report("A4: the app role reads and inserts, can't create a table, and is refused an audit update", reads && inserts && !ddl && !upd, a4);
  } else report("A4: the app role exists", false, a4);

  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
