/**
 * Released results — what a patient, and a family member who can see their record, is shown of a lab or imaging result.
 *
 *   RR1  before it is verified: the value (or impression) is on no patient-side surface: the timeline (whole and paged,
 *        own and proxy), Records, Reports, the home, a family member's view, notices, or the AI's sources
 *   RR2  the order itself still shows ("Lab ordered"), with no value and no "critical"
 *   RR3  staff still see the entered result in their timeline
 *   RR4  verified: the patient sees it
 *   RR5  corrected: the patient sees the new value and no longer the old one
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { amendResult, enterResult, verifyResult } from "../src/lib/hospital/labResultLifecycle";
import { amendReport, enterReport, verifyReport } from "../src/lib/hospital/imagingReportLifecycle";
import { viewMember } from "../src/lib/household/proxy";
import type { PatientAccessScope } from "../src/lib/patient/context";
import { buildRecords } from "../src/lib/patient/experience/records";
import { listReports } from "../src/lib/patient/experience/reports";
import { personHome } from "../src/lib/patient/personHome";
import { buildPatientTimeline, timelinePage } from "../src/lib/patient/timeline";
import { loadSource } from "../src/lib/rag/sources";
import { drain, reporter, sharer, tag } from "./lib/shareFixture";
import { clinicWithDoctor, linkedPatient, platformVerifier } from "./lib/clinicFixture";

const { report, done } = reporter();
const LAB_1 = `91.7${tag}`, LAB_2 = `92.8${tag}`, SCAN_1 = `impression one ${tag}`, SCAN_2 = `impression two ${tag}`;

async function main() {
  const c = await clinicWithDoctor(await platformVerifier(), `RR Clinic ${tag}`);
  const staff = await prisma.hospitalStaffProfile.findUniqueOrThrow({ where: { userId: c.userId }, select: { id: true } });
  const A = await linkedPatient(c.facilityId);
  const Q = await sharer(); // a family member with a grant over A's record
  await prisma.proxyGrant.create({ data: { memberPersonId: A.personId, proxyPersonId: Q.personId, basis: "MEMBER_CHOICE", status: "ACTIVE", grantedByPersonId: A.personId, permissions: ["VIEW"], categories: ["LABS", "IMAGING", "PRESCRIPTIONS", "UPLOADS"] as never } });
  const enc = await prisma.encounter.create({ data: { patientId: A.patientId, facilityId: c.facilityId, type: "OPD", status: "IN_CONSULTATION" } });
  const order = await prisma.labOrder.create({ data: { encounterId: enc.id, patientId: A.patientId, testName: `Potassium ${tag}`, category: "BIOCHEMISTRY", status: "IN_PROGRESS", orderedByStaffId: staff.id } });
  const scan = await prisma.imagingOrder.create({ data: { encounterId: enc.id, patientId: A.patientId, modality: "CT", studyDescription: `Head ${tag}`, orderedByStaffId: staff.id } });

  const scope = (self: boolean): PatientAccessScope => ({
    patientId: A.patientId, patientIds: [A.patientId], facilityId: c.facilityId, isSelf: self, ...(self ? {} : { delegationId: "rr" }),
    allowedClasses: new Set(["RECORDS", "REPORTS"]) as PatientAccessScope["allowedClasses"],
  });
  /** Everything the patient side is served, by surface. */
  const surfaces = async (): Promise<Record<string, string>> => {
    await drain();
    const [own, proxy, ownPage, proxyPage, records, delegate, reports, home, member, notices] = await Promise.all([
      buildPatientTimeline(A.patientId, { kind: "PATIENT" }), buildPatientTimeline(A.patientId, { kind: "PROXY" }),
      timelinePage(A.patientId, { kind: "PATIENT" }, { limit: 200 }), timelinePage(A.patientId, { kind: "PROXY" }, { limit: 200 }),
      buildRecords(scope(true)), buildRecords(scope(false)), listReports(scope(true)), personHome(A.userId), viewMember(Q.userId, A.personId),
      prisma.personNotification.findMany({ where: { personId: { in: [A.personId, Q.personId] } } }),
    ]);
    return Object.fromEntries(Object.entries({ own, proxy, ownPage, proxyPage, records, delegate, reports, home, member, notices }).map(([k, v]) => [k, JSON.stringify(v)]));
  };
  const showing = (s: Record<string, string>, ...texts: string[]) => Object.entries(s).filter(([, v]) => texts.some((t) => v.includes(t))).map(([k]) => k);
  const feeds = ["own", "proxy", "ownPage", "proxyPage", "records", "delegate"];
  const all = (found: string[]) => feeds.every((f) => found.includes(f));

  // Entered, not verified: both critical, so a "critical" flag would show too.
  const lab1 = await prisma.$transaction((tx) => enterResult(tx, { labOrderId: order.id, value: LAB_1, unit: "mmol/L", isCritical: true, releasedByStaffId: staff.id }));
  const scan1 = await prisma.$transaction((tx) => enterReport(tx, { imagingOrderId: scan.id, findings: "findings", impression: SCAN_1, isCritical: true, reportedByStaffId: staff.id } as Parameters<typeof enterReport>[1]));
  const before = await surfaces();
  const leaked = showing(before, LAB_1, SCAN_1);
  report("RR1a: before it is verified, no value or impression is on any patient-side surface", !leaked.length, leaked.join(", "));
  const sources = await Promise.all([loadSource({ sourceType: "LAB_RESULT", sourceId: lab1.id }), loadSource({ sourceType: "IMAGING_REPORT", sourceId: scan1.id })]);
  report("RR1b: …and the AI has nothing to read", sources.every((x) => x.action === "NOT_YET"), sources.map((x) => x.action).join(", "));
  const critical = showing(before, "CRITICAL", "Critical", "result entered", "report entered");
  report("RR2: the orders show, with no value, no \"critical\" and no \"entered\"", all(showing(before, `Lab ordered: Potassium ${tag}`)) && all(showing(before, `CT ordered: Head ${tag}`)) && !critical.length, critical.join(", "));
  const staffFeed = JSON.stringify(await buildPatientTimeline(A.patientId, { kind: "STAFF", facilityId: c.facilityId }));
  report("RR3: staff still see the entered result and report", staffFeed.includes(LAB_1) && staffFeed.includes(SCAN_1) && staffFeed.includes("CRITICAL"));

  await prisma.$transaction((tx) => verifyResult(tx, lab1.id, staff.id, c.userId));
  await prisma.$transaction((tx) => verifyReport(tx, scan1.id, staff.id, c.userId));
  const after = await surfaces();
  report("RR4: once verified, every feed shows them, Reports lists them, and the family member's view has the value",
    all(showing(after, LAB_1)) && all(showing(after, SCAN_1)) && after.reports.includes(`Potassium ${tag}`) && after.member.includes(LAB_1), `value in ${showing(after, LAB_1).join(", ")}`);

  await prisma.$transaction((tx) => amendResult(tx, lab1.id, { value: LAB_2, reason: "Transcription error", amendedByStaffId: staff.id }, c.userId));
  await prisma.$transaction((tx) => amendReport(tx, scan1.id, { findings: "findings", impression: SCAN_2, reason: "Wrong side", amendedByStaffId: staff.id }, c.userId));
  const corrected = await surfaces();
  const stale = showing(corrected, LAB_1, SCAN_1);
  report("RR5: corrected: every feed shows the new value, none the old one", all(showing(corrected, LAB_2)) && all(showing(corrected, SCAN_2)) && !stale.length, stale.length ? `old value in ${stale.join(", ")}` : "");

  await done();
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
