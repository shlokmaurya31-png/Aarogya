/**
 * Week 4c (4b follow-up b) — the browser smoke tests' fixture: synthetic
 * people only, uniquely tagged per run (the database is not reset).
 *   - a patient at the Pune demo facility (SYNTHETIC), with a login;
 *   - a doctor there, with an appointment with the patient today;
 *   - a small verified record (a released hemoglobin result, an allergy),
 *     indexed for the AI;
 *   - a visit code the patient issued and the doctor redeemed (an ACTIVE
 *     share), which the doctor's smoke opens;
 *   - a scan-like sample report PDF for the patient's smoke to upload;
 *   - Week 5b: the patient's own verified phone (a household's parental consent);
 *   - Week 5a: a verified, listed general physician in the directory (a
 *     hospital location at Pune with sessions all day, so a slot is always
 *     inside the booking share's window), with a login.
 *   - Week 5 final: a lab technician, a nurse and a pharmacist with logins,
 *     and an all-day clinic schedule for the doctor (the front desk books it);
 *   - Week 5c: the visit two hours ahead (inside the pre-arrival window),
 *     the facility admin's login (the desk), and the Pune facility's own
 *     test-mode payment gateway (secrets from this run's environment).
 * Import only after DATABASE_URL points at the smoke database.
 */
import { enableAiLanguagesForTests } from "./aiLanguages";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { prisma } from "../../src/lib/db";
import { appNow } from "../../src/lib/time/clock";
import { hashPassword } from "../../src/lib/auth/password";
import { registerPatientAccount } from "../../src/lib/patient/selfRegistration";
import { dispatchPendingDomainEvents } from "../../src/lib/events/dispatcher";
import { setUpClinic } from "../../src/lib/clinic/setup";
import { registerWalkIn } from "../../src/lib/clinic/queue";
import { clinicCtx, clinicDoctor, platformVerifier, setupBody } from "./clinicFixture";
import { registerAllConsumers } from "../../src/lib/runner/consumers";
import { emitFacilityEvent } from "../../src/lib/events/facilityEvent";
import { recordAllergy } from "../../src/lib/hospital/clinicalRecords";
import { issueAccessCode, redeemAccessCode } from "../../src/lib/patient/accessSession";
import { fixtureById, fixturePdf } from "../../src/lib/documents/fixtures";
import { ensurePrimaryMembership } from "../../prisma/seedData/staffMembership";
import { seedDemoLicensure } from "../../prisma/seedData/licensure";
import { registerDoctor, updateOwnProfile } from "../../src/lib/doctors/profile";
import { decideVerification, submitVerification } from "../../src/lib/doctors/verification";
import { addHospitalLocation, claimStaffProfile, decideStaffLink } from "../../src/lib/doctors/locations";
import { refreshNextSlot } from "../../src/lib/doctors/slots";

export const PUNE = "fac-amc-pune";
/** Week 5c: the smoke run's gateway secrets live under this reference (scripts/e2e-smoke.ts sets them). */
export const E2E_GATEWAY_REF = "E2E_SMOKE";

export interface ConsoleLogin { email: string; secret: string }

export interface E2eFixture {
  tag: string;
  password: string;
  patient: { email: string; patientId: string; name: string; verifiedPhone: string };
  doctor: { email: string; name: string };
  networkDoctor: { email: string; name: string };
  /** Platform console: members with their authenticator secrets (base32), and a doctor whose verification is open. */
  console: { owner: ConsoleLogin; admin: ConsoleLogin; support: ConsoleLogin; viewer: ConsoleLogin; pendingDoctor: string; hospitalAdminEmail: string };
  /** Console 2's journeys: members of their own, so their sign-ins don't spend the other journeys' per-account code limit. */
  console2: { owner: ConsoleLogin; admin: ConsoleLogin; viewer: ConsoleLogin };
  /** Console 3's phone-width journey: an owner of its own (sign-in allows 5 authenticator codes per account in 15 minutes). */
  console3: { owner: ConsoleLogin };
  /** Command centre's journeys: an owner and a viewer of their own. */
  commandCentre: { owner: ConsoleLogin; viewer: ConsoleLogin };
  /** Week 5c: the facility admin (the desk), the visit to check in for, the gateway's secret reference. */
  desk: { email: string };
  /** Security wave 1: authenticator secrets (base32) of accounts that must enrol before their first session, by email. */
  mfa: Record<string, string>;
  /** Week 5 final: the hospital journeys' other logins. */
  labTech: { email: string };
  nurse: { email: string; name: string };
  pharmacist: { email: string };
  frontDesk: { email: string };
  /** RAG Phase 2: approves knowledge documents. */
  superintendent: { email: string };
  appointmentId: string;
  gatewaySecretRef: string;
  shareId: string;
  samplePdf: string;
  sampleTitle: string;
  /** Flagship 4a: one re-import renamed a patient, another changed a phone; both wait in the import review queue. */
  importReview: { renamedFrom: string; renamedTo: string; phoneChanged: string };
  /** RAG Phase 6a: the staff surfaces' other logins, and approved knowledge documents (one per access class) the AI cites. */
  billing: { email: string };
  radiologyTech: { email: string };
  /** RAG Phase 6b: the patient's Hindi kidney report (uploaded, read, confirmed), and her elderly father, whose labs-only AI proxy she is. */
  patientUpload: { title: string };
  parent: { name: string; personId: string };
  knowledge: { clinical: string; formulary: string; billing: string; allStaff: string; critical: string };
  /** Clinic first: a verified doctor with no clinic yet (sets one up in the journey); a solo doctor at two clinics. */
  clinic: { doctor: { email: string }; solo: { email: string; clinicOne: string; clinicTwo: string; patientOne: string; patientTwo: string } };
}

async function drain() {
  for (let i = 0; i < 40; i++) {
    const r = await dispatchPendingDomainEvents({ now: new Date(), batchSize: 500, maxDurationMs: 60_000 });
    if (r.claimed === 0) return;
  }
}

export async function buildE2eFixture(outDir: string): Promise<E2eFixture> {
  // RAG Phase 7 (3b): the journeys ask in every app language: switched on, as platform staff would, for the test.
  await enableAiLanguagesForTests();
  registerAllConsumers();
  const tag = `${Date.now().toString(36)}${randomBytes(2).toString("hex")}`;
  const password = `Smoke-${tag}-pw1`;
  const hash = await hashPassword(password);
  if (!(await prisma.facility.findUnique({ where: { id: PUNE }, select: { id: true } }))) throw new Error(`The seed facility ${PUNE} is missing; seed the database first.`);

  // The doctor.
  const dept = await prisma.department.findFirstOrThrow({ where: { facilityId: PUNE }, select: { id: true } });
  const doctorName = `Dr. Smoke ${tag}`;
  const doctorUser = await prisma.user.create({ data: { email: `e2e-doctor-${tag}@verify.aarogya`, passwordHash: hash, role: "DOCTOR", displayName: doctorName } });
  const staff = await prisma.hospitalStaffProfile.create({ data: { userId: doctorUser.id, departmentId: dept.id, displayRole: "Physician" } });
  await ensurePrimaryMembership(prisma, doctorUser.id, PUNE, { isAdmin: false });

  // The patient (synthetic), with a phone unique to this run.
  const name = `Smoke Patient ${tag}`;
  const email = `e2e-patient-${tag}@verify.aarogya`;
  const phone = `9${String(parseInt(randomBytes(4).toString("hex"), 16) % 1_000_000_000).padStart(9, "0")}`;
  const a = await registerPatientAccount({ facilityId: PUNE, fullName: name, email, passwordHash: hash, sex: "F", dob: new Date("1984-02-02"), phone });
  if (a.status !== "LINKED_NEW") throw new Error(`fixture patient: ${a.status}`);
  const personId = (await prisma.personAccount.findUniqueOrThrow({ where: { userId: a.userId } })).personId;
  await prisma.person.update({ where: { id: personId }, data: { dataClassification: "SYNTHETIC", preferredLanguage: "en" } });
  const patientId = (await prisma.personPatientLink.findFirstOrThrow({ where: { personId, status: "ACTIVE" } })).patientId;
  // Week 5b: a verified phone of the person's own (where a household's parental-consent code goes).
  const verifiedPhone = `+91${phone}`;
  await prisma.personContact.create({ data: { personId, kind: "PHONE", value: verifiedPhone, verifiedAt: new Date() } });

  // A small verified record, indexed for the AI.
  const enc = await prisma.encounter.create({ data: { patientId, facilityId: PUNE, type: "OPD", status: "IN_CONSULTATION", chiefComplaint: "Tiredness for two weeks" } });
  const order = await prisma.labOrder.create({ data: { encounterId: enc.id, patientId, testName: "Hemoglobin", category: "Hematology", orderedByStaffId: staff.id } });
  const hb = await prisma.labResult.create({ data: { labOrderId: order.id, value: "10.4", unit: "g/dL", referenceRange: "12.0 - 15.5", abnormalFlag: "LOW", status: "VERIFIED", resultedAt: new Date(Date.now() - 3 * 86_400_000) } });
  await prisma.$transaction((tx) => emitFacilityEvent(tx, { type: "LabResultReleased", aggregateId: hb.id, facilityId: PUNE, payload: { resultId: hb.id, orderId: order.id, patientId } }));
  await recordAllergy({ patientId, facilityId: PUNE, substance: "Penicillin", reaction: "rash", severity: "severe", byUserId: doctorUser.id });
  // Two hours ahead on the app's clock, frozen at 12:00 IST of the run's day (scripts/lib/testClock.ts):
  // the check-in window is open and the visit is upcoming whatever the real time.
  const start = new Date(appNow().getTime() + 120 * 60_000);
  const appointment = await prisma.appointment.create({ data: { facilityId: PUNE, doctorStaffId: staff.id, patientId, scheduledStart: start, scheduledEnd: new Date(start.getTime() + 900_000), createdByStaffId: staff.id, reason: "Follow-up for low hemoglobin" } });

  // The share: the patient's visit code, redeemed by the doctor.
  const issued = await issueAccessCode(patientId, a.userId, "E2E smoke visit");
  const redeemed = await redeemAccessCode({ code: issued.code, doctorUserId: doctorUser.id, doctorStaffId: staff.id, doctorName, facilityId: PUNE });
  if (!redeemed) throw new Error("fixture share: the code was not redeemed");
  await drain();

  // Week 5a: a directory doctor, through the real services (register, verify, list, link, locate).
  const netName = `Dr. Network ${tag}`;
  const netUser = await prisma.user.create({ data: { email: `e2e-network-${tag}@verify.aarogya`, passwordHash: hash, role: "DOCTOR", displayName: netName } });
  const netStaff = await prisma.hospitalStaffProfile.create({ data: { userId: netUser.id, departmentId: dept.id, displayRole: "General physician" } });
  await ensurePrimaryMembership(prisma, netUser.id, PUNE, { isAdmin: false });
  const verifierUser = await prisma.user.create({ data: { email: `e2e-verifier-${tag}@verify.aarogya`, passwordHash: hash, role: "AAROGYA_ADMIN", displayName: "Smoke verifier" } });
  const adminUser = await prisma.user.create({ data: { email: `e2e-admin-${tag}@verify.aarogya`, passwordHash: hash, role: "HOSPITAL_ADMIN", displayName: "Smoke admin" } });
  await prisma.hospitalStaffProfile.create({ data: { userId: adminUser.id, departmentId: dept.id, displayRole: "Admin" } });
  await ensurePrimaryMembership(prisma, adminUser.id, PUNE, { isAdmin: true });
  const doc = await registerDoctor(netUser.id, { registrationNumber: `E2E${tag}`.toUpperCase(), stateCouncil: "MMC", registrationYear: 2008, specialties: ["GENERAL_MEDICINE"], languages: ["en", "hi"] });
  const vcase = await submitVerification(netUser.id, [{ bytes: Buffer.from("%PDF-1.4\n%%EOF\n"), contentType: "application/pdf", originalName: "registration.pdf" }]);
  await decideVerification(verifierUser.id, vcase.caseId, { decision: "APPROVE" });
  await updateOwnProfile(netUser.id, { listed: true });
  const link = await claimStaffProfile(netUser.id, PUNE);
  await decideStaffLink({ userId: adminUser.id, facilityId: PUNE }, link.id, true);
  const loc = await addHospitalLocation(netUser.id, { facilityId: PUNE, modes: ["IN_PERSON", "VIDEO"], lat: 18.5204, lng: 73.8567, pincode: "411001" });
  for (let dow = 0; dow < 7; dow++) await prisma.doctorScheduleBlock.create({ data: { staffId: netStaff.id, facilityId: PUNE, dayOfWeek: dow, startMinute: 0, endMinute: 1440, slotDurationMinutes: 15 } });
  await refreshNextSlot(loc.id);
  void doc;
  await drain();

  // Week 5 final: the lab, the ward and the pharmacy; the doctor's clinic all day (the desk books it).
  const login = async (role: "LAB_TECHNICIAN" | "NURSE" | "PHARMACIST" | "FRONT_DESK" | "MEDICAL_SUPERINTENDENT", label: string) => {
    const u = await prisma.user.create({ data: { email: `e2e-${role.toLowerCase()}-${tag}@verify.aarogya`, passwordHash: hash, role, displayName: `Smoke ${label} ${tag}` } });
    await prisma.hospitalStaffProfile.create({ data: { userId: u.id, departmentId: dept.id, displayRole: label } });
    await ensurePrimaryMembership(prisma, u.id, PUNE, { isAdmin: false });
    return u;
  };
  const labUser = await login("LAB_TECHNICIAN", "Lab technician");
  const nurseUser = await login("NURSE", "Nurse");
  const pharmacistUser = await login("PHARMACIST", "Pharmacist");
  const frontDeskUser = await login("FRONT_DESK", "Front desk");
  // RAG Phase 2: the knowledge approver (the admin uploads, the superintendent approves).
  const superintendentUser = await login("MEDICAL_SUPERINTENDENT", "Medical superintendent");
  for (let dow = 0; dow < 7; dow++) await prisma.doctorScheduleBlock.create({ data: { staffId: staff.id, facilityId: PUNE, dayOfWeek: dow, startMinute: 0, endMinute: 1440, slotDurationMinutes: 15 } });
  // The demo licensure (synthetic): the doctor may prescribe, the pharmacist dispense, the lab verify.
  await seedDemoLicensure(prisma as never);

  // RAG Phase 6a: the staff surfaces' journeys. The nurse is assigned to the patient (the handoff and chart Q&A need it);
  // billing and radiology logins; approved knowledge documents, one per access class, uploaded by the administrator and
  // approved by the superintendent (two people), so every surface's knowledge answer has something to cite.
  await prisma.nursingAssignment.create({ data: { facilityId: PUNE, nurseStaffId: (await prisma.hospitalStaffProfile.findUniqueOrThrow({ where: { userId: nurseUser.id } })).id, patientId, assignedByStaffId: staff.id, startAt: new Date(Date.now() - 3_600_000) } });
  const login6a = async (role: "BILLING_STAFF" | "RADIOLOGY_TECH", label: string) => {
    const u = await prisma.user.create({ data: { email: `e2e-${role.toLowerCase()}-${tag}@verify.aarogya`, passwordHash: hash, role, displayName: `Smoke ${label} ${tag}` } });
    await prisma.hospitalStaffProfile.create({ data: { userId: u.id, departmentId: dept.id, displayRole: label } });
    await ensurePrimaryMembership(prisma, u.id, PUNE, { isAdmin: false });
    return u;
  };
  const billingUser = await login6a("BILLING_STAFF", "Billing");
  const radiologyUser = await login6a("RADIOLOGY_TECH", "Radiology technician");
  const { uploadKnowledge, approveKnowledgeVersion } = await import("../../src/lib/knowledge/service");
  const { ingestKnowledgeVersion } = await import("../../src/lib/knowledge/ingest");
  const org = (await prisma.facility.findUniqueOrThrow({ where: { id: PUNE }, select: { organizationId: true } })).organizationId;
  // Security wave 1: a hospital admin enrols an authenticator before their first session; the journeys answer its code.
  const totpLib = await import("../../src/lib/auth/totp");
  const adminTotp = await totpLib.beginTotpEnrolment(adminUser.id);
  await totpLib.confirmTotpEnrolment(adminUser.id, totpLib.hotp(totpLib.base32Decode(adminTotp.secret), totpLib.stepAt(Date.now())));
  await prisma.user.update({ where: { id: adminUser.id }, data: { mfaLastStep: null } });
  const kAdmin = { userId: adminUser.id, role: "HOSPITAL_ADMIN" as const, facilityId: PUNE, organizationId: org, orgAdmin: false };
  const kSuper = { userId: superintendentUser.id, role: "MEDICAL_SUPERINTENDENT" as const, facilityId: PUNE, organizationId: org, orgAdmin: false };
  const knowledge = { clinical: `Sepsis bundle ${tag}`, formulary: `Insulin storage ${tag}`, billing: `Cashless claims ${tag}`, allStaff: `Hand hygiene ${tag}`, critical: `Laboratory critical values ${tag}` };
  for (const [title, type, accessClass, body] of [
    [knowledge.clinical, "SOP", "CLINICAL", "# Sepsis bundle\n\nTake blood cultures before the first antibiotic dose.\n\nGive the first antibiotic dose within 1 hour of recognising sepsis.\n"],
    [knowledge.formulary, "FORMULARY", "PHARMACY", "# Insulin storage\n\nStore unopened insulin in a refrigerator at 2 to 8 °C.\n\nAn opened insulin pen may be kept at room temperature for up to 28 days.\n"],
    [knowledge.billing, "ADMIN", "BILLING", "# Cashless claims\n\nSend the cashless pre-authorisation request within 24 hours of admission.\n"],
    [knowledge.allStaff, "POLICY", "ALL_STAFF", "# Hand hygiene\n\nRub hands with alcohol hand rub for 20 to 30 seconds.\n"],
    [knowledge.critical, "SOP", "CLINICAL", "# Laboratory critical values\n\nA potassium above 6.0 mEq/L is a critical value; phone the treating doctor at once.\n\nA sodium below 120 mEq/L is a critical value.\n"],
  ] as const) {
    const u = await uploadKnowledge(kAdmin, { title, documentType: type, accessClass, scope: "FACILITY", language: "en", fileName: `${title.toLowerCase().replace(/\s+/g, "-")}.md`, declaredType: "text/markdown", bytes: Buffer.from(body, "utf8") });
    await ingestKnowledgeVersion(u.versionId);
    await approveKnowledgeVersion(kSuper, u.versionId);
  }
  await drain();

  // RAG Phase 6b: the patient's own uploaded report in Hindi, read by the worker and confirmed by her (her AI stays off
  // until she turns it on in the browser); her elderly father, with his AI on, a hospital record (a haemoglobin, a
  // medicine, a sensitive diagnosis) and a labs-only proxy grant to her with the AI.
  const { uploadPersonDocument } = await import("../../src/lib/person/documents");
  const { bulkReview, listOwnFacts } = await import("../../src/lib/documents/review");
  const { decidePersonConsent } = await import("../../src/lib/person/consent");
  const uploadTitle = `गुर्दे की जाँच ${tag}`;
  await uploadPersonDocument(a.userId, { bytes: await fixturePdf(fixtureById("lab-hi-kft")!), contentType: "application/pdf", originalName: "kft-hi.pdf", title: uploadTitle, type: "REPORT" });
  await drain();
  const ownFacts = await listOwnFacts(a.userId);
  if (ownFacts.length) await bulkReview(a.userId, { decisions: ownFacts.map((x) => ({ factId: x.id, version: x.version, decision: "CONFIRM" })) });
  // Indexed now (the confirmations' events), not by the worker after the app starts: the first journey may ask about them.
  await drain();
  const parentName = `Ramesh Smoke ${tag}`;
  const pr = await registerPatientAccount({ facilityId: PUNE, fullName: parentName, email: `e2e-parent-${tag}@verify.aarogya`, passwordHash: hash, sex: "M", dob: new Date("1948-08-08") });
  if (pr.status !== "LINKED_NEW") throw new Error(`fixture parent: ${pr.status}`);
  const parentPersonId = (await prisma.personAccount.findUniqueOrThrow({ where: { userId: pr.userId } })).personId;
  await prisma.person.update({ where: { id: parentPersonId }, data: { dataClassification: "SYNTHETIC", preferredLanguage: "en", displayName: parentName } });
  const parentPatientId = (await prisma.personPatientLink.findFirstOrThrow({ where: { personId: parentPersonId, status: "ACTIVE" } })).patientId;
  const penc = await prisma.encounter.create({ data: { patientId: parentPatientId, facilityId: PUNE, type: "OPD", status: "IN_CONSULTATION", chiefComplaint: "Follow-up" } });
  const porder = await prisma.labOrder.create({ data: { encounterId: penc.id, patientId: parentPatientId, testName: "Hemoglobin", category: "Hematology", orderedByStaffId: staff.id } });
  const phb = await prisma.labResult.create({ data: { labOrderId: porder.id, value: "12.6", unit: "g/dL", referenceRange: "13.0 - 17.0", abnormalFlag: "LOW", status: "VERIFIED", resultedAt: new Date(Date.now() - 2 * 86_400_000) } });
  await prisma.$transaction((tx) => emitFacilityEvent(tx, { type: "LabResultReleased", aggregateId: phb.id, facilityId: PUNE, payload: { resultId: phb.id, orderId: porder.id, patientId: parentPatientId } }));
  await prisma.medicationOrder.create({ data: { encounterId: penc.id, patientId: parentPatientId, drugName: "Amlodipine", dose: "5 mg", route: "ORAL", frequency: "OD", orderedByStaffId: staff.id, status: "ACTIVE" } });
  await prisma.diagnosis.create({ data: { patientId: parentPatientId, encounterId: penc.id, diagnosis: "Major depressive disorder", code: "F32.9", codeSystem: "ICD-10", type: "FINAL", diagnosedByStaffId: staff.id } });
  await decidePersonConsent({ userId: pr.userId, purpose: "AI_ASSISTANCE", decision: "GRANTED" });
  await prisma.proxyGrant.create({ data: { memberPersonId: parentPersonId, proxyPersonId: personId, basis: "MEMBER_CHOICE", permissions: ["VIEW", "USE_AI"], categories: ["LABS"], sensitiveCategories: [], status: "ACTIVE", grantedByPersonId: parentPersonId } });
  await drain();

  // Week 5c: the facility's own payment gateway, in test mode (the run's secrets are in the environment).
  const { setFacilityGateway } = await import("../../src/lib/insurance/hospitalPayments");
  await setFacilityGateway({ userId: adminUser.id, facilityId: PUNE }, { keyId: `rzp_test_e2e${tag}`.slice(0, 40), secretRef: E2E_GATEWAY_REF, mode: "TEST", enabled: true });

  // Flagship 4a: two re-imported patients whose details differ, for the import review screen (a real CSV import, then a re-import).
  const { dryRunImport, confirmImport } = await import("../../src/lib/hospital/legacyImport/service");
  const importProfile = { sourceSystem: `E2E-${tag}`, dateFormat: "DD/MM/YYYY", patients: { columns: { mrn: "MRN", fullName: "Name", sex: "Gender", dob: "DOB", phone: "Mobile" }, sex: { M: "M", F: "F" } } };
  const importAs = { userId: adminUser.id, facilityId: PUNE };
  const reviewNames = [`Imported Rename ${tag}`, `Imported Phone ${tag}`];
  for (const rows of [
    [`R1-${tag},Imported Person ${tag},F,01/02/1970,9800011111`, `R2-${tag},${reviewNames[1]},M,03/04/1965,9800022222`],
    [`R1-${tag},${reviewNames[0]},F,01/02/1970,9800011111`, `R2-${tag},${reviewNames[1]},M,03/04/1965,9800033333`],
  ]) {
    const csv = { profile: importProfile, patientsCsv: ["MRN,Name,Gender,DOB,Mobile", ...rows].join("\n") };
    await confirmImport(importAs, { ...csv, dryRunHash: (await dryRunImport(PUNE, csv)).dryRunHash });
  }
  await drain();

  // Platform console: one member per role, each with an authenticator app (secret kept for the browser journeys).
  const { beginTotpEnrolment, confirmTotpEnrolment, base32Decode, hotp, stepAt } = await import("../../src/lib/auth/totp");
  await prisma.platformMember.updateMany({ where: { removedAt: null }, data: { removedAt: new Date() } });
  const consoleLogin = async (name: string, role: "PLATFORM_OWNER" | "PLATFORM_ADMIN" | "PLATFORM_SUPPORT" | "PLATFORM_VIEWER") => {
    const u = await prisma.user.create({ data: { email: `e2e-console-${name}-${tag}@verify.aarogya`, passwordHash: hash, role: "AAROGYA_ADMIN", displayName: `Console ${name} ${tag}` } });
    await prisma.platformMember.create({ data: { userId: u.id, role } });
    const b = await beginTotpEnrolment(u.id);
    await confirmTotpEnrolment(u.id, hotp(base32Decode(b.secret), stepAt(Date.now())));
    await prisma.user.update({ where: { id: u.id }, data: { mfaLastStep: null } });
    return { email: u.email, secret: b.secret };
  };
  const consoleLogins = { owner: await consoleLogin("owner", "PLATFORM_OWNER"), admin: await consoleLogin("admin", "PLATFORM_ADMIN"), support: await consoleLogin("support", "PLATFORM_SUPPORT"), viewer: await consoleLogin("viewer", "PLATFORM_VIEWER") };
  const console2Logins = { owner: await consoleLogin("c2-owner", "PLATFORM_OWNER"), admin: await consoleLogin("c2-admin", "PLATFORM_ADMIN"), viewer: await consoleLogin("c2-viewer", "PLATFORM_VIEWER") };
  const console3Logins = { owner: await consoleLogin("c3-owner", "PLATFORM_OWNER") };
  // Command centre: an owner and a viewer of their own (each sign-in spends authenticator codes per account).
  const commandCentreLogins = { owner: await consoleLogin("cc-owner", "PLATFORM_OWNER"), viewer: await consoleLogin("cc-viewer", "PLATFORM_VIEWER") };
  const pendName = `Dr. Pending ${tag}`;
  const pendUser = await prisma.user.create({ data: { email: `e2e-pending-doctor-${tag}@verify.aarogya`, passwordHash: hash, role: "DOCTOR", displayName: pendName } });
  await registerDoctor(pendUser.id, { registrationNumber: `PEND${tag}`.toUpperCase(), stateCouncil: "MMC", registrationYear: 2012, specialties: ["GENERAL_MEDICINE"], languages: ["en"] });
  await submitVerification(pendUser.id, [{ bytes: Buffer.from("%PDF-1.4\n%%EOF\n"), contentType: "application/pdf", originalName: "registration.pdf" }]);

  // Clinic first: a verified doctor with no clinic, and a solo doctor at two clinics with a waiting patient in each.
  const clinicVerifier = await platformVerifier();
  const clinicDoc = await clinicDoctor(clinicVerifier, { passwordHash: hash, name: `Dr. Clinic ${tag}` });
  const solo = await clinicDoctor(clinicVerifier, { passwordHash: hash, name: `Dr. Solo ${tag}` });
  const clinicOne = (await setUpClinic(solo.userId, setupBody(`Solo One ${tag}`))).facilityId;
  const clinicTwo = (await setUpClinic(solo.userId, setupBody(`Solo Two ${tag}`))).facilityId;
  const [patientOne, patientTwo] = [`Clinic One Patient ${tag}`, `Clinic Two Patient ${tag}`];
  await registerWalkIn(await clinicCtx(solo.userId, clinicOne), { fullName: patientOne, sex: "FEMALE", ageYears: 41, phone: "9822200001" });
  await registerWalkIn(await clinicCtx(solo.userId, clinicTwo), { fullName: patientTwo, sex: "MALE", ageYears: 52, phone: "9822200002" });

  mkdirSync(outDir, { recursive: true });
  const samplePdf = path.join(outDir, "sample-report.pdf");
  writeFileSync(samplePdf, await fixturePdf(fixtureById("lab-en-cbc")!));
  const fixture: E2eFixture = {
    tag, password, patient: { email, patientId, name, verifiedPhone }, doctor: { email: doctorUser.email, name: doctorName }, networkDoctor: { email: netUser.email, name: netName },
    console: { ...consoleLogins, pendingDoctor: pendName, hospitalAdminEmail: adminUser.email }, console2: console2Logins, console3: console3Logins, commandCentre: commandCentreLogins,
    desk: { email: adminUser.email }, mfa: { [adminUser.email]: adminTotp.secret }, appointmentId: appointment.id, gatewaySecretRef: E2E_GATEWAY_REF,
    labTech: { email: labUser.email }, nurse: { email: nurseUser.email, name: nurseUser.displayName }, pharmacist: { email: pharmacistUser.email }, frontDesk: { email: frontDeskUser.email }, superintendent: { email: superintendentUser.email },
    shareId: redeemed.id, samplePdf, sampleTitle: `Blood count ${tag}`,
    importReview: { renamedFrom: `Imported Person ${tag}`, renamedTo: reviewNames[0], phoneChanged: reviewNames[1] },
    billing: { email: billingUser.email }, radiologyTech: { email: radiologyUser.email }, knowledge,
    patientUpload: { title: uploadTitle }, parent: { name: parentName, personId: parentPersonId },
    clinic: { doctor: { email: clinicDoc.email }, solo: { email: solo.email, clinicOne, clinicTwo, patientOne, patientTwo } },
  };
  writeFileSync(path.join(outDir, "fixture.json"), JSON.stringify(fixture, null, 2));
  return fixture;
}
