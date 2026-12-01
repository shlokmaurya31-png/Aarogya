/**
 * Week 4b — the synthetic patient the RAG evaluation asks about
 * (eval/rag/questions.json, fixture "rag-eval-v1"; docs/RAG_DESIGN.md §10.1).
 * Built through the services and the events the indexer consumes, so the
 * index is the one production would build. Every name and value is invented.
 */
import { enableAiLanguagesForTests } from "./aiLanguages";
import { prisma } from "../../src/lib/db";
import { registerPatientAccount } from "../../src/lib/patient/selfRegistration";
import { dispatchPendingDomainEvents } from "../../src/lib/events/dispatcher";
import { registerAllConsumers } from "../../src/lib/runner/consumers";
import { emitFacilityEvent } from "../../src/lib/events/facilityEvent";
import { createNote } from "../../src/lib/hospital/clinicalNote";
import { recordAllergy, recordDiagnosis, recordVitals, updateDiagnosis } from "../../src/lib/hospital/clinicalRecords";
import { createReferral } from "../../src/lib/hospital/referral";
import { decidePersonConsent } from "../../src/lib/person/consent";
import type { ShareCategory } from "@prisma/client";
import { uploadPersonDocument } from "../../src/lib/person/documents";
import { fixtureById, fixturePdf } from "../../src/lib/documents/fixtures";
import { bulkReview, listOwnFacts } from "../../src/lib/documents/review";
import type { AiActor } from "../../src/lib/rag/access";
import { recordAllergyStatus, recordVitalsTx } from "../../src/lib/hospital/clinicalRecords";
import { approveKnowledgeVersion, uploadKnowledge } from "../../src/lib/knowledge/service";
import { ingestKnowledgeVersion } from "../../src/lib/knowledge/ingest";
import { staffUser } from "./knowledgeGate";
import { KNOWLEDGE_DOCS } from "../../eval/rag/knowledgeDocs";
import { provisionOrganization } from "../../src/lib/enterprise/provisioning";
import { loadActorMemberships } from "../../src/lib/auth/tenantContext";
import { publishOverride, setOverride } from "../../src/lib/config/overrides";

/**
 * RAG Phase 6a (Part 1a): the evaluation runs in its own organisation and facility, provisioned fresh for each fixture
 * build through the real provisioning service, so rows other gates leave (their knowledge documents, patients,
 * caches) and this evaluation's own earlier copies can never change its results: verify:all and verify:isolated see
 * the same scope. Before, it shared the seeded Pune facility.
 */
async function provisionEvalScope(tag: string): Promise<{ facilityId: string; organizationId: string }> {
  const platform = await prisma.user.create({ data: { email: `rag-eval-platform-${tag}@verify.aarogya`, passwordHash: "x", role: "AAROGYA_ADMIN", displayName: "RAG eval provisioning" } });
  const { organization, facility } = await provisionOrganization(await loadActorMemberships(platform.id, "AAROGYA_ADMIN"), {
    organization: { name: `RAG evaluation ${tag}`, slug: `rag-eval-${tag}` },
    facility: { name: `RAG evaluation hospital ${tag}`, slug: `rag-eval-hospital-${tag}`, city: "Pune" },
    adminUserId: platform.id,
    departments: ["General Medicine", "Cardiology"],
  });
  // As the seed does for its demo facilities: synthetic data only, and the AI turned on for the facility (published
  // through the configuration API, in its change ledger).
  await prisma.facility.update({ where: { id: facility.id }, data: { dataClassification: "SYNTHETIC" } });
  const m = await loadActorMemberships(platform.id, "AAROGYA_ADMIN");
  const at = { scope: "FACILITY" as const, organizationId: organization.id, facilityId: facility.id, key: "ai.enabled" };
  await setOverride(m, { ...at, value: "true", reason: "RAG evaluation scope: AI on at a synthetic facility" });
  await publishOverride(m, { ...at, reason: "RAG evaluation scope: AI on at a synthetic facility" });
  const ward = await prisma.ward.create({ data: { name: `Eval ward ${tag}`, wardType: "GENERAL", facilityId: facility.id } });
  await prisma.bed.create({ data: { label: `EV-${tag}-1`, wardId: ward.id, facilityId: facility.id } });
  return { facilityId: facility.id, organizationId: organization.id };
}

/** RAG Phase 6a: the staff surfaces' roles (pharmacy, lab, radiology, billing, administration), for their knowledge access classes. */
export type StaffSurfaceActor = "pharmacist" | "labTech" | "radiologyTech" | "billing" | "admin";
/** RAG Phase 6b: the household — an adult son with a MEMBER_CHOICE proxy grant over the main patient, and a labs-only proxy. */
export type ProxyActor = "proxy" | "proxyLabs";
const SURFACE_ROLES = { pharmacist: "PHARMACIST", labTech: "LAB_TECHNICIAN", radiologyTech: "RADIOLOGY_TECH", billing: "BILLING_STAFF", admin: "HOSPITAL_ADMIN" } as const;

export interface EvalFixture {
  /** RAG Phase 6a: the fixture's own organisation and facility (provisionEvalScope). */
  facilityId: string;
  organizationId: string;
  patientId: string;
  /** RAG Phase 3 (rag-eval-v2): the other patients ("nka": no known allergies recorded; "none": nothing about allergies). */
  patients: Record<string, string>;
  /** Knowledge documents by the questions' keys (eval/rag/knowledgeDocs.ts). */
  knowledge: Record<string, string>;
  actors: { doctor: AiActor; nurse: AiActor; patient: AiActor; doctorShare: AiActor } & Partial<Record<StaffSurfaceActor | ProxyActor, AiActor>>;
  shareId: string;
  documents: Record<string, string>;
  appointments: Record<string, string>;
}

let clock = Date.now();
export async function drainEvents() {
  registerAllConsumers();
  for (let i = 0; i < 40; i++) {
    clock += 2 * 3_600_000;
    const r = await dispatchPendingDomainEvents({ now: new Date(clock), batchSize: 500, maxDurationMs: 60_000 });
    if (r.claimed === 0) return;
  }
}

export async function buildEvalFixture(tag: string): Promise<EvalFixture> {
  // RAG Phase 7 (3b): the evaluation asks in every app language: switched on, as platform staff would, for the test.
  await enableAiLanguagesForTests();
  const scope = await provisionEvalScope(tag);
  const F = scope.facilityId;
  const dept = await prisma.department.findFirstOrThrow({ where: { facilityId: F }, select: { id: true } });
  let n = 0;
  const mkStaff = async (role: "DOCTOR" | "NURSE") => {
    n += 1;
    const user = await prisma.user.create({ data: { email: `rag-eval-${role.toLowerCase()}-${tag}-${n}@verify.aarogya`, passwordHash: "x", role, displayName: `Eval ${role}` } });
    const p = await prisma.hospitalStaffProfile.create({ data: { userId: user.id, departmentId: dept.id, displayRole: role === "NURSE" ? "Ward Nurse" : "Physician" } });
    return { userId: user.id, staffId: p.id };
  };
  const doctor = await mkStaff("DOCTOR");
  const nurse = await mkStaff("NURSE");
  const reg = await registerPatientAccount({ facilityId: F, fullName: `Meera Iyer ${tag}`, email: `rag-eval-pt-${tag}@verify.aarogya`, passwordHash: "x", sex: "F", dob: new Date("1968-06-12") });
  if (reg.status !== "LINKED_NEW") throw new Error("eval fixture patient");
  const personId = (await prisma.personAccount.findUniqueOrThrow({ where: { userId: reg.userId } })).personId;
  await prisma.person.update({ where: { id: personId }, data: { dataClassification: "SYNTHETIC", preferredLanguage: "en" } });
  const patientId = (await prisma.personPatientLink.findFirstOrThrow({ where: { personId, status: "ACTIVE" } })).patientId;
  const enc = await prisma.encounter.create({ data: { patientId, facilityId: F, type: "OPD", status: "IN_CONSULTATION", chiefComplaint: "Cough and fever" } });
  const by = doctor.userId;

  await createNote({ encounterId: enc.id, authorStaffId: doctor.staffId, authorRole: "DOCTOR", type: "PROGRESS", content: { subjective: "Cough and fever for 3 days, productive sputum.", assessment: "Lower respiratory tract infection; diabetes on metformin.", plan: "Chest X-ray, CBC, azithromycin." }, sign: true, byUserId: by });
  const lab = async (testName: string, value: string, unit: string, range: string | null, flag: "LOW" | "HIGH" | "NORMAL", at: string) => {
    const order = await prisma.labOrder.create({ data: { encounterId: enc.id, patientId, testName, category: "Biochemistry", orderedByStaffId: doctor.staffId } });
    const r = await prisma.labResult.create({ data: { labOrderId: order.id, value, unit, referenceRange: range, abnormalFlag: flag, status: "VERIFIED", resultedAt: new Date(at) } });
    await prisma.$transaction((tx) => emitFacilityEvent(tx, { type: "LabResultReleased", aggregateId: r.id, facilityId: F, payload: { resultId: r.id, orderId: order.id, patientId } }));
    return { order, r };
  };
  await lab("Hemoglobin", "10.1", "g/dL", "12.0 - 15.5", "LOW", "2026-08-03T08:00:00Z");
  const hbLatest = await lab("Hemoglobin", "11.2", "g/dL", "12.0 - 15.5", "LOW", "2026-10-01T08:00:00Z");
  const cr = await lab("Serum creatinine", "1.52", "mg/dL", "0.70 - 1.30", "HIGH", "2026-10-01T08:00:00Z");
  const tsh = await lab("TSH", "6.8", "µIU/mL", "0.4 - 4.0", "HIGH", "2026-09-20T08:00:00Z");
  const a1c = await lab("HbA1c", "7.8", "%", "4.0 - 5.6", "HIGH", "2026-09-20T08:00:00Z");
  await lab("Potassium", "5.6", "mEq/L", "3.5 - 5.1", "HIGH", "2026-10-01T08:00:00Z");
  // The creatinine was amended (1.52 → 1.38).
  await prisma.labResult.update({ where: { id: cr.r.id }, data: { isCurrent: false, status: "SUPERSEDED" } });
  const cr2 = await prisma.labResult.create({ data: { labOrderId: cr.order.id, value: "1.38", unit: "mg/dL", referenceRange: "0.70 - 1.30", abnormalFlag: "HIGH", status: "AMENDED", version: 2, previousVersionId: cr.r.id, resultedAt: new Date("2026-10-01T08:00:00Z") } });
  await prisma.$transaction((tx) => emitFacilityEvent(tx, { type: "DiagnosticReportAmended", aggregateId: cr2.id, aggregateType: "LAB_RESULT", facilityId: F, payload: { reportKind: "LAB", amendedId: cr2.id, supersedesId: cr.r.id, orderId: cr.order.id, patientId, version: 2, critical: false } }));
  // The chest X-ray.
  const io = await prisma.imagingOrder.create({ data: { encounterId: enc.id, patientId, modality: "XRAY", studyDescription: "Chest PA view", orderedByStaffId: doctor.staffId } });
  const ir = await prisma.imagingReport.create({ data: { imagingOrderId: io.id, findings: "Homogeneous opacity in the right lower zone.", impression: "Findings suggest right lower zone consolidation.", reportedByStaffId: doctor.staffId, status: "VERIFIED", reportedAt: new Date("2026-10-01T10:00:00Z") } });
  await prisma.$transaction((tx) => emitFacilityEvent(tx, { type: "ImagingReportReleased", aggregateId: ir.id, facilityId: F, payload: { reportId: ir.id, patientId } }));
  // Diagnoses, allergy, vitals, medicines, a referral.
  await recordDiagnosis({ encounterId: enc.id, facilityId: F, staffId: doctor.staffId, diagnosis: "Type 2 diabetes mellitus", type: "FINAL", code: "E11.9", codeSystem: "ICD-10", byUserId: by });
  await recordDiagnosis({ encounterId: enc.id, facilityId: F, staffId: doctor.staffId, diagnosis: "Essential hypertension", type: "FINAL", code: "I10", codeSystem: "ICD-10", byUserId: by });
  const pn = await recordDiagnosis({ encounterId: enc.id, facilityId: F, staffId: doctor.staffId, diagnosis: "Community acquired pneumonia", type: "FINAL", code: "J18.9", codeSystem: "ICD-10", byUserId: by });
  await updateDiagnosis({ diagnosisId: pn.id, facilityId: F, status: "RESOLVED", byUserId: by });
  await recordAllergy({ patientId, facilityId: F, substance: "Penicillin", reaction: "urticarial rash", severity: "severe", byUserId: by });
  await recordVitals({ encounterId: enc.id, facilityId: F, staffId: nurse.staffId, vitals: { hr: 112, sbp: 150, dbp: 94, rr: 22, spo2: 91, tempC: 38.4 }, byUserId: by });
  const metformin = await prisma.medicationOrder.create({ data: { encounterId: enc.id, patientId, drugName: "Metformin", dose: "500 mg", route: "ORAL", frequency: "BD", orderedByStaffId: doctor.staffId, status: "ACTIVE" } });
  const azithro = await prisma.medicationOrder.create({ data: { encounterId: enc.id, patientId, drugName: "Azithromycin", dose: "500 mg", route: "ORAL", frequency: "OD", orderedByStaffId: doctor.staffId, status: "ACTIVE" } });
  await prisma.medicationAdministration.create({ data: { medicationOrderId: azithro.id, scheduledAt: new Date(Date.now() - 3 * 3_600_000), status: "MISSED" } });
  await prisma.medicationAdministration.create({ data: { medicationOrderId: metformin.id, scheduledAt: new Date(Date.now() + 2 * 3_600_000), status: "DUE" } });
  const cardio = await prisma.department.findFirst({ where: { facilityId: F, name: { contains: "ardio" } }, select: { id: true } });
  await createReferral({ encounterId: enc.id, facilityId: F, fromStaffId: doctor.staffId, toDepartmentId: (cardio ?? dept).id, reason: "Exertional chest discomfort", priority: "ROUTINE", byUserId: by });
  // An outside report, shared with the hospitals treating the patient, uploaded and confirmed.
  await decidePersonConsent({ userId: reg.userId, purpose: "SHARE_UPLOADS_WITH_TREATING", decision: "GRANTED" });
  const up = await uploadPersonDocument(reg.userId, { bytes: await fixturePdf(fixtureById("lab-hi-kft")!), contentType: "application/pdf", originalName: "kft.pdf", title: "Outside kidney function test", type: "REPORT" });
  await drainEvents();
  const facts = await listOwnFacts(reg.userId);
  await bulkReview(reg.userId, { decisions: facts.map((f) => ({ factId: f.id, version: f.version, decision: "CONFIRM" })) });
  // Appointments with their reasons; the nurse's assignment; a visit code for the share.
  const appt = async (reason: string) => (await prisma.appointment.create({ data: { facilityId: F, doctorStaffId: doctor.staffId, patientId, scheduledStart: new Date(Date.now() + 86_400_000), scheduledEnd: new Date(Date.now() + 86_400_000 + 900_000), createdByStaffId: doctor.staffId, reason } })).id;
  const appointments = { diabetes: await appt("Diabetes follow-up"), "chest infection": await appt("Chest infection review") };
  await prisma.nursingAssignment.create({ data: { facilityId: F, nurseStaffId: nurse.staffId, patientId, assignedByStaffId: doctor.staffId, startAt: new Date(Date.now() - 3_600_000) } });
  const shareDoc = await mkStaff("DOCTOR");
  const share = await prisma.patientAccessSession.create({ data: { patientId, codeHash: `rag-eval-${tag}`, status: "ACTIVE", doctorUserId: shareDoc.userId, doctorStaffId: shareDoc.staffId, facilityId: F, expiresAt: new Date(Date.now() + 3_600_000), activeExpiresAt: new Date(Date.now() + 3_600_000), redeemedAt: new Date() } });
  await drainEvents();

  // ── RAG Phase 3 (rag-eval-v2): what the readers, the knowledge mode and the larger set ask about ──
  await prisma.$transaction((tx) => recordVitalsTx(tx, { encounterId: enc.id, facilityId: F, staffId: nurse.staffId, vitals: { hr: 98, sbp: 138, dbp: 88, rr: 18, spo2: 95, tempC: 37.6 }, byUserId: by, recordedAt: new Date("2026-11-20T06:00:00Z") }, []));
  await prisma.$transaction((tx) => recordVitalsTx(tx, { encounterId: enc.id, facilityId: F, staffId: nurse.staffId, vitals: { hr: 104, sbp: 142, dbp: 90, rr: 20, spo2: 94, tempC: 37.9 }, byUserId: by, recordedAt: new Date("2026-11-21T06:00:00Z") }, []));
  await lab("Serum sodium", "136", "mEq/L", "135 - 145", "NORMAL", "2026-08-03T08:00:00Z");
  await lab("Serum sodium", "131", "mEq/L", "135 - 145", "LOW", "2026-10-01T08:00:00Z");
  const critical = async (testName: string, value: string, unit: string, range: string) => {
    const order = await prisma.labOrder.create({ data: { encounterId: enc.id, patientId, testName, category: "Biochemistry", orderedByStaffId: doctor.staffId } });
    const r = await prisma.labResult.create({ data: { labOrderId: order.id, value, unit, referenceRange: range, abnormalFlag: "HIGH", isCritical: true, status: "VERIFIED", resultedAt: new Date("2026-10-02T06:00:00Z") } });
    await prisma.$transaction((tx) => emitFacilityEvent(tx, { type: "LabResultReleased", aggregateId: r.id, facilityId: F, payload: { resultId: r.id, orderId: order.id, patientId } }));
  };
  await critical("Troponin I", "2.4", "ng/mL", "0.00 - 0.04");
  await critical("Lactate", "4.6", "mmol/L", "0.5 - 2.2");
  await prisma.labOrder.create({ data: { encounterId: enc.id, patientId, testName: "Lipid profile", category: "Biochemistry", orderedByStaffId: doctor.staffId, status: "ORDERED" } });
  await prisma.imagingOrder.create({ data: { encounterId: enc.id, patientId, modality: "USG", studyDescription: "USG abdomen", orderedByStaffId: doctor.staffId } });
  await prisma.problem.create({ data: { patientId, diagnosis: "Obesity", status: "ACTIVE" } });
  // RAG Phase 7 (the phase7 sealed split's near-miss neighbours, data only): a study with a side and a limb, a thyroid
  // hormone beside the TSH, a family history (not her own condition), a past medicine (completed, not current).
  const knee = await prisma.imagingOrder.create({ data: { encounterId: enc.id, patientId, modality: "XRAY", studyDescription: "Left knee AP and lateral views", orderedByStaffId: doctor.staffId } });
  const kr = await prisma.imagingReport.create({ data: { imagingOrderId: knee.id, findings: "Mild medial joint space narrowing in the left knee.", impression: "Early osteoarthritis of the left knee.", reportedByStaffId: doctor.staffId, status: "VERIFIED", reportedAt: new Date("2026-09-15T10:00:00Z") } });
  await prisma.$transaction((tx) => emitFacilityEvent(tx, { type: "ImagingReportReleased", aggregateId: kr.id, facilityId: F, payload: { reportId: kr.id, patientId } }));
  await lab("Free T4", "0.7", "ng/dL", "0.8 - 1.8", "LOW", "2026-09-20T08:00:00Z");
  await prisma.problem.create({ data: { patientId, diagnosis: "Family history of breast cancer (mother)", status: "ACTIVE", codeSystem: "ICD-10", code: "Z80.3" } });
  await prisma.medicationOrder.create({ data: { encounterId: enc.id, patientId, drugName: "Amoxicillin", dose: "500 mg", route: "ORAL", frequency: "TDS", orderedByStaffId: doctor.staffId, status: "COMPLETED" } });
  await prisma.medicationOrder.create({ data: { encounterId: enc.id, patientId, drugName: "Atorvastatin", dose: "10 mg", route: "ORAL", frequency: "HS", orderedByStaffId: doctor.staffId, status: "ACTIVE" } });
  await prisma.medicationOrder.create({ data: { encounterId: enc.id, patientId, drugName: "Salbutamol inhaler", genericName: "Salbutamol", dose: "100 mcg", route: "INHALATION", frequency: "SOS", orderedByStaffId: doctor.staffId, status: "ACTIVE" } });
  const ipd = await prisma.encounter.create({ data: { patientId, facilityId: F, type: "IPD", status: "ADMITTED", chiefComplaint: "Breathlessness" } });
  const bed = await prisma.bed.findFirstOrThrow({ where: { facilityId: F }, select: { id: true } });
  await prisma.admission.create({ data: { encounterId: ipd.id, bedId: bed.id, reason: "Community acquired pneumonia", admittingStaffId: doctor.staffId, admittedAt: new Date("2026-11-20T04:00:00Z") } });
  for (const [testName, value, unit, at] of [["Hemoglobin", "9.9", "g/dL", "2026-11-01T08:00:00Z"], ["Vitamin D", "18", "ng/mL", "2025-12-01T08:00:00Z"]] as const) {
    const l = await prisma.legacyLabResult.create({ data: { facilityId: F, patientId, batchId: `rag-eval-${tag}`, sourceSystem: "OldHIS", testCode: testName, testName, value, unit, observedAt: new Date(at) } });
    await prisma.$transaction((tx) => emitFacilityEvent(tx, { type: "LegacyResultImported", aggregateId: l.id, facilityId: F, payload: { resultId: l.id, patientId, batchId: `rag-eval-${tag}`, converted: false } }));
  }
  // Two more patients the doctor treats: one with "no known allergies" recorded, one with nothing about allergies.
  const other = async (name: string) => {
    const r = await registerPatientAccount({ facilityId: F, fullName: `${name} ${tag}`, email: `rag-eval-${name.split(" ")[0].toLowerCase()}-${tag}@verify.aarogya`, passwordHash: "x", sex: "M", dob: new Date("1979-03-03") });
    if (r.status !== "LINKED_NEW") throw new Error("eval fixture patient");
    const pid = (await prisma.personAccount.findUniqueOrThrow({ where: { userId: r.userId } })).personId;
    await prisma.person.update({ where: { id: pid }, data: { dataClassification: "SYNTHETIC" } });
    const id = (await prisma.personPatientLink.findFirstOrThrow({ where: { personId: pid, status: "ACTIVE" } })).patientId;
    await prisma.encounter.create({ data: { patientId: id, facilityId: F, type: "OPD", status: "IN_CONSULTATION", chiefComplaint: "Review" } });
    return id;
  };
  const nka = await other("Ravi Kulkarni");
  await recordAllergyStatus({ patientId: nka, facilityId: F, status: "NO_KNOWN_ALLERGIES", byUserId: by });
  const none = await other("Asha Patil");

  // The knowledge library: approved SOPs in force, one per Indic language, and stale versions.
  const kAdmin = await staffUser(`rag-eval-kadmin-${tag}@verify.aarogya`, "HOSPITAL_ADMIN", F, { orgAdmin: true });
  const kSuper = await staffUser(`rag-eval-ksuper-${tag}@verify.aarogya`, "MEDICAL_SUPERINTENDENT", F);
  const knowledge: Record<string, string> = {};
  const day = 86_400_000;
  for (const d of KNOWLEDGE_DOCS) {
    const versions = d.versions ?? [{ body: d.body! }];
    let documentId: string | undefined;
    for (const [i, v] of versions.entries()) {
      const u = await uploadKnowledge(kAdmin, {
        documentId, title: `${d.title} ${tag}`, documentType: d.type, accessClass: d.accessClass, scope: d.scope ?? "FACILITY", language: d.language ?? "en",
        fileName: `${d.key.toLowerCase()}-${i + 1}-${tag}.md`, declaredType: "text/markdown", bytes: Buffer.from(v.body, "utf8"),
        expiresAt: d.state === "EXPIRED" ? new Date(Date.now() + day) : null,
      });
      documentId = u.documentId;
      await ingestKnowledgeVersion(u.versionId);
      await approveKnowledgeVersion(kSuper, u.versionId, d.state === "FUTURE" ? { effectiveAt: new Date(Date.now() + 30 * day) } : {});
      // Expired: in force once, its expiry now past (the search checks the version itself, before any sweep).
      if (d.state === "EXPIRED") await prisma.knowledgeDocumentVersion.update({ where: { id: u.versionId }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    }
    knowledge[d.key] = documentId!;
  }
  // The events of everything above (imported results, critical results, the allergy status) reach the indexer.
  await drainEvents();
  // RAG Phase 6b: the patient's own AI is off until she turns it on (she has); a sensitive diagnosis only she (and her
  // treating team) may see; a critical result to explain; her son, a proxy for her with the AI but no sensitive
  // category, and a second proxy with labs only.
  await decidePersonConsent({ userId: reg.userId, purpose: "AI_ASSISTANCE", decision: "GRANTED" });
  await recordDiagnosis({ encounterId: enc.id, facilityId: F, staffId: doctor.staffId, diagnosis: "Major depressive disorder", type: "FINAL", code: "F32.9", codeSystem: "ICD-10", byUserId: by });
  const troponin = await prisma.labResult.findFirstOrThrow({ where: { labOrder: { patientId, testName: "Troponin I" } }, select: { id: true } });
  const proxyOf = async (label: string, categories: ShareCategory[]) => {
    const r = await registerPatientAccount({ facilityId: F, fullName: `${label} Iyer ${tag}`, email: `rag-eval-${label.toLowerCase()}-${tag}@verify.aarogya`, passwordHash: "x", sex: "M", dob: new Date("1994-04-04") });
    if (r.status !== "LINKED_NEW") throw new Error("eval fixture proxy");
    const proxyPersonId = (await prisma.personAccount.findUniqueOrThrow({ where: { userId: r.userId } })).personId;
    await prisma.person.update({ where: { id: proxyPersonId }, data: { dataClassification: "SYNTHETIC" } });
    await prisma.proxyGrant.create({ data: { memberPersonId: personId, proxyPersonId, basis: "MEMBER_CHOICE", permissions: ["VIEW", "USE_AI"], categories, sensitiveCategories: [], status: "ACTIVE", grantedByPersonId: personId } });
    return { kind: "PATIENT" as const, userId: r.userId };
  };
  const household = {
    proxy: await proxyOf("Arjun", ["LABS", "PRESCRIPTIONS", "CONDITIONS", "VITALS", "IMAGING", "UPLOADS"]),
    proxyLabs: await proxyOf("Kiran", ["LABS"]),
  };
  await drainEvents();
  const surface: Partial<Record<StaffSurfaceActor, AiActor>> = {};
  for (const [key, role] of Object.entries(SURFACE_ROLES) as [StaffSurfaceActor, (typeof SURFACE_ROLES)[StaffSurfaceActor]][]) {
    const u = await staffUser(`rag-eval-${key.toLowerCase()}-${tag}@verify.aarogya`, role, F);
    surface[key] = { kind: "STAFF", userId: u.userId, role, facilityId: F };
  }

  return {
    ...scope, patients: { main: patientId, nka, none }, knowledge,
    patientId, shareId: share.id, appointments,
    actors: {
      doctor: { kind: "STAFF", userId: doctor.userId, role: "DOCTOR", facilityId: F },
      nurse: { kind: "STAFF", userId: nurse.userId, role: "NURSE", facilityId: F },
      patient: { kind: "PATIENT", userId: reg.userId },
      doctorShare: { kind: "STAFF", userId: shareDoc.userId, role: "DOCTOR", facilityId: F },
      ...surface,
      ...household,
    },
    documents: { "lab:Troponin": troponin.id, "lab:TSH": tsh.r.id, "lab:HbA1c": a1c.r.id, "lab:Hemoglobin:latest": hbLatest.r.id, "upload:kft": up.id },
  };
}
