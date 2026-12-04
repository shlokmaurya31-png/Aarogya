/**
 * Security wave 1 — every staff read of a record is in the append-only record-access log, shown to the person and the
 * hospital admin, with alerts.
 *
 *   R1  a doctor's chart, timeline, summary and document reads, and an AI answer about the patient, each write one
 *       RecordAccessLog row in the same request (actor, role, facility, patient, surface, purpose CARE)
 *   R2  the patient sees those reads in their own access log ("Opened your record", the treating hospital)
 *   R3  the log is append-only: an update, a delete and a truncate are refused by the database
 *   R4  the log holds no clinical content (its columns are exactly the metadata)
 *   R5  alerts: more than 50 patients in an hour (VOLUME), 20+ after hours (AFTER_HOURS), and a staff member reading
 *       their own household's record (OWN_HOUSEHOLD), each once
 *   R6  the hospital admin sees the doctor's reads (security/record-access)
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
process.env.SMS_PROVIDER = "outbox";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { registerPatientAccount } from "../src/lib/patient/selfRegistration";
import { loginAs, startServer } from "./lib/appServer";
import { staff, tag } from "./lib/shareFixture";
import { child, manager } from "./lib/householdFixture";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const PUNE = "fac-amc-pune";
const PW = "copper meadow signal lantern";

async function main() {
  const doc = await staff(PUNE, "DOCTOR");
  const admin = await staff(PUNE, "HOSPITAL_ADMIN");
  for (const u of [doc, admin]) await prisma.user.update({ where: { id: u.userId }, data: { passwordHash: await hashPassword(PW) } });
  const docEmail = (await prisma.user.findUniqueOrThrow({ where: { id: doc.userId } })).email;
  const adminEmail = (await prisma.user.findUniqueOrThrow({ where: { id: admin.userId } })).email;
  const pEmail = `ra-patient-${tag}@verify.aarogya`;
  const reg = await registerPatientAccount({ facilityId: PUNE, fullName: `Access Gate ${tag}`, email: pEmail, passwordHash: await hashPassword(PW), sex: "F", dob: new Date("1984-03-03") });
  if (reg.status !== "LINKED_NEW") throw new Error(`registration ${reg.status}`);
  const patientId = reg.patientId!;
  await prisma.allergy.create({ data: { patientId, substance: `Penicillin ${tag}`, severity: "MODERATE", reaction: "rash" } }).catch(() => undefined);
  // The record AI answers staff about a patient they're treating: an open outpatient visit at this facility.
  await prisma.encounter.create({ data: { patientId, facilityId: PUNE, type: "OPD" } });

  const { base, child: server } = await startServer({ EMAIL_PROVIDER: "" });
  try {
    // ── R1 ──
    const docCookie = await loginAs(base, docEmail, PW);
    const before = await prisma.recordAccessLog.count({ where: { patientId } });
    const reads: [string, string][] = [["CHART", `/api/hospital/patients/${patientId}/chart`], ["TIMELINE", `/api/hospital/patients/${patientId}/timeline`], ["SUMMARY", `/api/hospital/patients/${patientId}/summary`], ["DOCUMENT", `/api/hospital/documents?patientId=${patientId}`]];
    const perSurface: string[] = [];
    for (const [surface, url] of reads) {
      const n0 = await prisma.recordAccessLog.count({ where: { patientId, surface: surface as never } });
      const r = await fetch(base + url, { headers: { cookie: docCookie } });
      const n1 = await prisma.recordAccessLog.count({ where: { patientId, surface: surface as never, actorUserId: doc.userId, actorRole: "DOCTOR", facilityId: PUNE, purpose: "CARE" } });
      if (!(r.ok && n1 === n0 + 1)) perSurface.push(`${surface}: ${r.status}, rows ${n0}->${n1}`);
    }
    const { askAi } = await import("../src/lib/rag/ask");
    const a0 = await prisma.recordAccessLog.count({ where: { patientId, surface: "AI_ANSWER" } });
    const ai = await askAi({ kind: "STAFF", userId: doc.userId, role: "DOCTOR", facilityId: PUNE } as never, { mode: "CHART_QA", patientId, question: "What allergies does the patient have?" } as never).catch((e) => ({ outcome: `error ${(e as Error).message}` }));
    const a1 = await prisma.recordAccessLog.count({ where: { patientId, surface: "AI_ANSWER", actorUserId: doc.userId } });
    report("R1: chart, timeline, summary, documents and an AI answer each write one record-access row in the request",
      perSurface.length === 0 && a1 === a0 + 1 && (await prisma.recordAccessLog.count({ where: { patientId } })) === before + 5, perSurface.join("; ") || `AI ${(ai as { outcome?: string }).outcome}, rows ${a0}->${a1}`);

    // ── R2 ──
    const pCookie = await loginAs(base, pEmail, PW);
    const log = await (await fetch(`${base}/api/patient/person/access-log`, { headers: { cookie: pCookie } })).json().catch(() => ({}));
    const entries = JSON.stringify(log);
    report("R2: the patient sees the doctor's reads in their own access log", /Opened your record/.test(entries) && /treating hospital/i.test(entries), entries.slice(0, 120));

    // ── R6 ──
    const adminCookie = await loginAs(base, adminEmail, PW);
    const rep = await (await fetch(`${base}/api/hospital/security/record-access?patientId=${patientId}`, { headers: { cookie: adminCookie } })).json().catch(() => ({}));
    const repReads = (rep as { reads?: { role: string; surface: string }[] }).reads ?? [];
    report("R6: the hospital admin sees the doctor's reads", repReads.filter((r) => r.role === "DOCTOR").length >= 5, `reads ${repReads.length}`);
  } finally { server.kill(); }

  // ── R3 ──
  const refused = async (sql: string) => prisma.$executeRawUnsafe(sql).then(() => false, () => true);
  const r3 = [await refused(`UPDATE "RecordAccessLog" SET "purpose" = 'CARE' WHERE "patientId" = '${patientId}'`), await refused(`DELETE FROM "RecordAccessLog" WHERE "patientId" = '${patientId}'`), await refused(`TRUNCATE "RecordAccessLog"`)];
  report("R3: the record-access log refuses update, delete and truncate", r3.every(Boolean), r3.join("/"));

  // ── R4 ──
  const cols = (await prisma.$queryRaw<{ c: string }[]>`SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'RecordAccessLog' ORDER BY 1`).map((x) => x.c).join(",");
  report("R4: the log holds metadata only", cols === "actorRole,actorUserId,at,breakGlassId,facilityId,id,patientId,purpose,surface", cols);

  // ── R5 ──
  const { recordStaffAccess } = await import("../src/lib/audit/recordAccess");
  const bulk = await staff(PUNE, "NURSE");
  const day = new Date(); day.setUTCHours(6, 30, 0, 0); // 12:00 India time
  for (let i = 0; i < 51; i++) await recordStaffAccess({ actorUserId: bulk.userId, actorRole: "NURSE", facilityId: PUNE, patientId: `ra-fake-${tag}-${i}`, surface: "CHART" }, new Date(day.getTime() + i * 1000));
  const night = await staff(PUNE, "NURSE");
  const late = new Date(); late.setUTCHours(17, 40, 0, 0); // 23:10 India time
  for (let i = 0; i < 20; i++) await recordStaffAccess({ actorUserId: night.userId, actorRole: "NURSE", facilityId: PUNE, patientId: `ra-night-${tag}-${i}`, surface: "CHART" }, new Date(late.getTime() + i * 1000));
  const M = await manager();
  const kid = await child(M, 8, `Access kid ${tag}`);
  const kidPatient = await prisma.patient.create({ data: { facilityId: PUNE, uhid: `RA${tag}`.toUpperCase().slice(0, 20), fullName: `Access kid ${tag}`, sex: "F", dob: new Date("2018-01-01") } });
  await prisma.personPatientLink.create({ data: { personId: kid.childPersonId, patientId: kidPatient.id, facilityId: PUNE, status: "ACTIVE", linkedAt: new Date(), method: "SELF_CREATED", linkedByUserId: M.userId } });
  await recordStaffAccess({ actorUserId: M.userId, actorRole: "NURSE", facilityId: PUNE, patientId: kidPatient.id, surface: "CHART" });
  const kinds = async (u: string) => (await prisma.auditEvent.findMany({ where: { type: "security.accessAlert", userId: u }, select: { detail: true } })).map((e) => (e.detail as { kind?: string }).kind);
  const v = await kinds(bulk.userId), n = await kinds(night.userId), h = await kinds(M.userId);
  report("R5: alerts fire once each: volume, after-hours bulk, own household", v.filter((k) => k === "VOLUME").length === 1 && n.filter((k) => k === "AFTER_HOURS").length === 1 && h.filter((k) => k === "OWN_HOUSEHOLD").length === 1, `volume ${v.join(",")}; night ${n.join(",")}; household ${h.join(",")}`);

  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
