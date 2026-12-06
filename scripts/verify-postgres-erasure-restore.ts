/**
 * Security wave 2 — erased people stay erased after a backup restore. A real test restore on this machine:
 *
 *   E1  the ledger export holds no personal data: per erasure only a keyed reference (not the internal id), the kind,
 *       the time and the object count; no id, name, email or phone of the person appears in the file
 *   E2  backup (pg_dump) → erase a person → export the ledger → restore the backup into a scratch database (the person
 *       is back) → replay the export there (npm run erasure:replay, against the restored database) → the person is
 *       erased again (purged, documents gone); a person who wasn't erased is untouched
 *   E3  replaying again changes nothing (already erased)
 *
 * The scratch database is created and dropped on the local server only (never staging or Supabase).
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { prisma } from "../src/lib/db";
import { getStorageAdapter } from "../src/lib/storage";
import { registerPatientAccount } from "../src/lib/patient/selfRegistration";
import { closePersonAccount, purgeClosedPersons } from "../src/lib/person/closure";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const ROOT = path.resolve(__dirname, "..");
const RESTORE_DB = "aarogya_verify_erasure_restore";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const later = (days: number) => new Date(Date.now() + days * 86_400_000);
const urlFor = (db: string) => { const u = new URL(process.env.DATABASE_URL!); u.pathname = `/${db}`; return u.toString(); };
const sh = (cmd: string, args: string[], env: NodeJS.ProcessEnv = process.env) => spawnSync(cmd, args, { cwd: ROOT, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 600_000 });

async function person(n: string) {
  const email = `restore-${n}-${tag}@verify.aarogya`, phone = `+9199${String(Date.now()).slice(-8)}`;
  const reg = await registerPatientAccount({ facilityId: "fac-amc-pune", fullName: `Restore ${n} ${tag}`, email, passwordHash: "x", sex: "F", dob: new Date("1984-04-04") });
  if (reg.status !== "LINKED_NEW") throw new Error(reg.status);
  const personId = (await prisma.personAccount.findUniqueOrThrow({ where: { userId: reg.userId } })).personId;
  const stored = await getStorageAdapter().put({ bucket: "patient-uploads", bytes: PDF, contentType: "application/pdf", originalName: "restore.pdf", scope: personId });
  await prisma.personDocument.create({ data: { personId, type: "LAB_REPORT", title: `Restore ${n}`, storageRef: stored.storageRef, sha256: stored.sha256, uploadedByUserId: reg.userId } });
  return { userId: reg.userId, personId, name: `Restore ${n} ${tag}`, email, phone };
}

async function main() {
  if (!/^(localhost|127\.0\.0\.1)$/.test(new URL(process.env.DATABASE_URL!).hostname)) throw new Error("Local server only.");
  const dir = mkdtempSync(path.join(tmpdir(), "aarogya-restore-"));
  const dump = path.join(dir, "backup.dump"), exportFile = path.join(dir, "erasure-ledger.json");
  const admin = new PrismaClient({ datasources: { db: { url: urlFor("postgres") } } });
  let restored: PrismaClient | null = null;
  try {
    const P = await person("erased"), Q = await person("kept");
    // 1. backup
    const d = sh("pg_dump", ["-Fc", "--no-owner", "--no-privileges", "-f", dump, process.env.DIRECT_URL ?? process.env.DATABASE_URL!]);
    if (d.status !== 0) throw new Error(`pg_dump failed: ${d.stderr.slice(-500)}`);
    // 2. erase P on the live database; export the ledger
    await closePersonAccount(P.userId, "CLOSE");
    await purgeClosedPersons({ now: later(31) });
    const ex = sh("npx", ["tsx", "scripts/erasure-ledger.ts", "export"]);
    if (ex.status !== 0) throw new Error(`export failed: ${ex.stderr.slice(-500)}`);
    writeFileSync(exportFile, ex.stdout);
    const text = readFileSync(exportFile, "utf8");
    const file = JSON.parse(text) as { version: number; entries: Record<string, unknown>[] };
    const leaks = [P.personId, P.userId, P.name, P.email, "Restore erased"].filter((x) => text.includes(x));
    const shapeOk = file.version === 2 && file.entries.length > 0 && file.entries.every((e) => JSON.stringify(Object.keys(e).sort()) === JSON.stringify(["at", "kind", "objectCount", "ref"]) && /^[0-9a-f]{64}$/.test(String(e.ref)));
    report("E1: the export holds no personal data: keyed references, kinds, times and counts only", shapeOk && leaks.length === 0, leaks.length ? `LEAKED ${leaks.length}` : `${file.entries.length} entries`);

    // 3. restore the backup into a scratch database
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${RESTORE_DB}`);
    await admin.$executeRawUnsafe(`CREATE DATABASE ${RESTORE_DB}`);
    const r = sh("pg_restore", ["--no-owner", "--no-privileges", "-d", urlFor(RESTORE_DB), dump]);
    restored = new PrismaClient({ datasources: { db: { url: urlFor(RESTORE_DB) } } });
    const back = await restored.person.findUnique({ where: { id: P.personId }, select: { purgedAt: true, displayName: true } });
    // 4. replay against the restored database (the operator's command, pointed at it)
    const replayEnv = { ...process.env, DATABASE_URL: urlFor(RESTORE_DB), DIRECT_URL: urlFor(RESTORE_DB) };
    const rp = sh("npx", ["tsx", "scripts/erasure-ledger.ts", "replay", exportFile], replayEnv);
    const after = await restored.person.findUnique({ where: { id: P.personId }, select: { purgedAt: true, displayName: true } });
    const docs = await restored.personDocument.count({ where: { personId: P.personId } });
    const kept = await restored.person.findUnique({ where: { id: Q.personId }, select: { purgedAt: true } });
    const keptDocs = await restored.personDocument.count({ where: { personId: Q.personId } });
    report("E2: after restoring a backup taken before the erasure, the person is back; replaying the export erases them again; others untouched",
      (r.status === 0 || r.status === 1) && !!back && !back.purgedAt && rp.status === 0 && !!after?.purgedAt && after.displayName === "Closed account" && docs === 0 && !!kept && !kept.purgedAt && keptDocs === 1,
      `restore ${r.status}, back ${!!back && !back.purgedAt}, replay ${rp.status} ${rp.stderr.trim().split("\n").pop()}, purged ${!!after?.purgedAt}, docs ${docs}, kept ${!!kept && !kept.purgedAt}/${keptDocs}`);
    // ── E3 ──
    const again = sh("npx", ["tsx", "scripts/erasure-ledger.ts", "replay", exportFile], replayEnv);
    const second = JSON.parse(again.stderr.trim().split("\n").pop() || "{}") as { replayed?: number; alreadyErased?: number };
    report("E3: replaying again changes nothing", again.status === 0 && second.replayed === 0 && (second.alreadyErased ?? 0) >= 1, JSON.stringify(second));
  } finally {
    await restored?.$disconnect();
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${RESTORE_DB} WITH (FORCE)`).catch(() => undefined);
    await admin.$disconnect();
    rmSync(dir, { recursive: true, force: true });
  }
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
