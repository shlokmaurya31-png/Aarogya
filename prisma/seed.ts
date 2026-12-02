/**
 * Seeds demo users (dev-only, clearly documented) + Institution + 25
 * synthetic teaching cases + achievement catalog. Run with `npm run db:seed`.
 * Safe to re-run: upserts by natural key, and each hospital phase is guarded
 * so a second run changes nothing.
 */
import { PrismaClient, Role, Course, LearningTrack, VerificationStatus, VerificationMethod } from "@prisma/client";
import { hashPassword } from "../src/lib/auth/password";
import { demoSeedRefusal } from "../src/lib/platform/demoGuard";
import { allCaseDefs } from "./seedData";
import { buildCase } from "./seedData/builder";
import { seedHospital } from "./seedData/hospital";
import { seedPhase1Extensions } from "./seedData/hospitalPhase1";
import { seedPhase2PatientFlow } from "./seedData/hospitalPhase2";
import { seedPhase3Clinical } from "./seedData/hospitalPhase3";
import { seedPhase5Billing, seedChargeCaptureTariffs } from "./seedData/hospitalPhase5";
import { seedPhase6aInventory } from "./seedData/hospitalPhase6a";
import { seedClinicalCatalogue } from "./seedData/clinicalCatalogue";
import { ensureCommercialBootstrap } from "../src/lib/commercial/bootstrap";
import { ensureBillingBootstrap } from "../src/lib/billing/bootstrap";
import { ensureWorkflowSeed } from "../src/lib/workflows/seed";
import { ensureConfigSeed } from "../src/lib/config/seed";
import { seedDemoLicensure } from "./seedData/licensure";
import { syncSeededOrderStatuses } from "./seedData/orderStatus";
import { importInnVersion } from "../src/lib/medicines/reference";
import { seedSymptomMap } from "./seedData/symptomMap";
import { INN_STARTER, INN_STARTER_VERSION } from "../src/lib/medicines/innStarter";

const prisma = new PrismaClient();

const ACHIEVEMENTS = [
  { code: "FIRST_DIAGNOSIS", title: "First Diagnosis", description: "Submitted your first case diagnosis.", icon: "stethoscope" },
  { code: "HUNDRED_CASES", title: "100 Cases", description: "Completed 100 clinical cases.", icon: "trophy" },
  { code: "CARDIOLOGY_EXPLORER", title: "Cardiology Explorer", description: "Completed 5 cardiology cases.", icon: "heart-pulse" },
  { code: "ECG_APPRENTICE", title: "ECG Apprentice", description: "Correctly interpreted 10 ECGs.", icon: "activity" },
  { code: "EMERGENCY_READY", title: "Emergency Ready", description: "Passed 3 emergency-acuity cases.", icon: "siren" },
  { code: "SAFE_PRESCRIBER", title: "Safe Prescriber", description: "Completed 10 RxLab prescriptions with zero danger-level warnings.", icon: "pill" },
  { code: "DIAGNOSTIC_DETECTIVE", title: "Diagnostic Detective", description: "Matched the full reference differential on 5 cases.", icon: "search" },
  { code: "SEVEN_DAY_STREAK", title: "Seven-Day Streak", description: "Maintained a 7-day learning streak.", icon: "flame" },
];

async function seedUsers() {
  const institution = await prisma.institution.upsert({
    where: { id: "inst-demo-aims" },
    update: {},
    create: {
      id: "inst-demo-aims",
      name: "Aarogya Institute of Medical Sciences (Demo)",
      type: "medical-college",
      city: "Bengaluru",
    },
  });

  await prisma.institutionDomain.upsert({
    where: { domain: "aims-demo.edu.in" },
    update: {},
    create: { domain: "aims-demo.edu.in", institutionId: institution.id },
  });

  const password = await hashPassword("Scholar@123");

  async function upsertUser(email: string, role: Role, displayName: string) {
    return prisma.user.upsert({
      where: { email },
      update: {},
      create: { email, role, displayName, passwordHash: password },
    });
  }

  const student = await upsertUser("student@demo.aarogya", Role.STUDENT, "Ananya Iyer");
  const studentFirstYear = await upsertUser("student.firstyear@demo.aarogya", Role.STUDENT, "Rohan Deshmukh");
  const studentNursing = await upsertUser("student.nursing@demo.aarogya", Role.STUDENT, "Priya Nair");
  const studentPharmacy = await upsertUser("student.pharmacy@demo.aarogya", Role.STUDENT, "Farhan Sheikh");
  await upsertUser("educator@demo.aarogya", Role.EDUCATOR, "Dr. Vikram Rao");
  await upsertUser("admin@demo.aarogya", Role.AAROGYA_ADMIN, "Aarogya Platform Admin");
  await upsertUser("doctor@demo.aarogya", Role.DOCTOR, "Dr. Meera Kapoor");

  async function upsertStudentProfile(
    userId: string,
    fullLegalName: string,
    course: Course,
    learningTrack: LearningTrack,
    academicYear: number,
    verified: boolean
  ) {
    // The name lives on the User (legalName + preferred displayName).
    await prisma.user.update({ where: { id: userId }, data: { legalName: fullLegalName, displayName: fullLegalName.split(" ")[0] } });
    await prisma.studentProfile.upsert({
      where: { userId },
      update: {},
      create: {
        userId,
        institutionId: institution.id,
        institutionNameFreeText: institution.name,
        course,
        learningTrack,
        academicYear,
        enrollmentYear: new Date().getFullYear() - academicYear + 1,
        expectedGraduation: new Date().getFullYear() + (5 - academicYear),
        institutionEmail: `${fullLegalName.toLowerCase().split(" ")[0]}@aims-demo.edu.in`,
        currentRotation: "Internal Medicine",
        clinicalInterests: ["Cardiology", "Emergency Medicine"],
        verificationStatus: verified ? VerificationStatus.VERIFIED : VerificationStatus.UNDER_REVIEW,
        verificationMethod: verified ? VerificationMethod.INSTITUTIONAL_EMAIL : undefined,
        verifiedAt: verified ? new Date() : undefined,
        streakDays: verified ? 4 : 0,
        clinicalXp: verified ? 1250 : 0,
      },
    });
  }

  await upsertStudentProfile(student.id, "Ananya Iyer", Course.MBBS, LearningTrack.MEDICINE, 5, true);
  await upsertStudentProfile(studentFirstYear.id, "Rohan Deshmukh", Course.MBBS, LearningTrack.MEDICINE, 1, true);
  await upsertStudentProfile(studentNursing.id, "Priya Nair", Course.BSC_NURSING, LearningTrack.NURSING, 2, true);
  await upsertStudentProfile(studentPharmacy.id, "Farhan Sheikh", Course.PHARM_D, LearningTrack.PHARMACY, 1, true);

  // Decision 3a: the demo platform admin is the local demo console owner (local only: assertSeedAllowed).
  const demoAdmin = await prisma.user.findUniqueOrThrow({ where: { email: "admin@demo.aarogya" }, select: { id: true } });
  await prisma.platformMember.upsert({ where: { userId: demoAdmin.id }, update: {}, create: { userId: demoAdmin.id, role: "PLATFORM_OWNER" } });
  console.log("Seeded demo users:");
  console.log("  student@demo.aarogya         / Scholar@123  (STUDENT, MBBS final year, verified)");
  console.log("  student.firstyear@demo.aarogya / Scholar@123 (STUDENT, MBBS year 1, verified)");
  console.log("  student.nursing@demo.aarogya  / Scholar@123  (STUDENT, BSc Nursing, verified)");
  console.log("  student.pharmacy@demo.aarogya / Scholar@123  (STUDENT, PharmD, verified)");
  console.log("  educator@demo.aarogya         / Scholar@123  (EDUCATOR)");
  console.log("  admin@demo.aarogya            / Scholar@123  (AAROGYA_ADMIN)");
  console.log("  doctor@demo.aarogya           / Scholar@123  (DOCTOR — placeholder for future migration)");
}

async function seedAchievements() {
  for (const a of ACHIEVEMENTS) {
    await prisma.achievement.upsert({ where: { code: a.code }, update: {}, create: a });
  }
  console.log(`Seeded ${ACHIEVEMENTS.length} achievements.`);
}

async function seedCases() {
  let created = 0;
  for (const def of allCaseDefs) {
    const built = buildCase(def);
    await prisma.clinicalCase.upsert({
      where: { slug: built.slug },
      update: {
        title: built.title,
        specialty: built.specialty,
        subspecialty: built.subspecialty,
        difficulty: built.difficulty,
        acuity: built.acuity,
        sourceType: built.sourceType,
        learnerTracks: built.learnerTracks,
        patientName: built.patientName,
        patientAgeBand: built.patientAgeBand,
        patientAgeExact: built.patientAgeExact,
        patientSex: built.patientSex,
        chiefComplaint: built.chiefComplaint,
        learningObjectives: built.learningObjectives,
        content: built.content as object,
        referenceDx: built.referenceDx,
        rubric: built.rubric as object,
        viva: built.viva as object,
        isPublished: true,
      },
      create: {
        slug: built.slug,
        title: built.title,
        specialty: built.specialty,
        subspecialty: built.subspecialty,
        difficulty: built.difficulty,
        acuity: built.acuity,
        sourceType: built.sourceType,
        learnerTracks: built.learnerTracks,
        patientName: built.patientName,
        patientAgeBand: built.patientAgeBand,
        patientAgeExact: built.patientAgeExact,
        patientSex: built.patientSex,
        chiefComplaint: built.chiefComplaint,
        learningObjectives: built.learningObjectives,
        content: built.content as object,
        referenceDx: built.referenceDx,
        rubric: built.rubric as object,
        viva: built.viva as object,
        isPublished: true,
      },
    });
    created += 1;
  }
  console.log(`Seeded ${created} synthetic teaching cases.`);
}

/**
 * Phase 4.5 hardening: this seed creates well-known-password demo accounts
 * and is dev/demo-only. Refuse to run against anything flagged production
 * unless explicitly opted in — explicit opt-in, not a DATABASE_URL string
 * heuristic, since host/name patterns are easy to get wrong.
 */
function assertSeedAllowed() {
  // Decision 3a: demo accounts and the demo console owner only on this machine (never staging or anywhere else).
  const notLocal = demoSeedRefusal();
  if (notLocal) { console.error(notLocal); process.exit(1); }
  const isProduction = process.env.NODE_ENV === "production";
  const explicitlyAllowed = process.env.ALLOW_DATABASE_SEED === "true";
  if (isProduction && !explicitlyAllowed) {
    console.error(
      "Refusing to run prisma/seed.ts: NODE_ENV=production and ALLOW_DATABASE_SEED is not set to 'true'. " +
        "This script creates well-known-password demo accounts and synthetic clinical data — development/demo use only."
    );
    process.exit(1);
  }
}

async function main() {
  assertSeedAllowed();
  await seedUsers();
  await seedAchievements();
  await seedCases();
  await seedHospital(prisma);
  await seedPhase1Extensions(prisma);
  await seedPhase2PatientFlow(prisma);
  await seedPhase3Clinical(prisma);
  await seedPhase5Billing(prisma);
  await seedPhase6aInventory(prisma);
  await seedClinicalCatalogue(prisma);
  await seedChargeCaptureTariffs(prisma);
  await seedDemoLicensure(prisma);
  await seedSymptomMap(prisma);
  // Week 4a: the curated WHO INN starter version (idempotent; versions are never edited).
  if (!(await prisma.medicineReference.count({ where: { source: "WHO_INN", version: INN_STARTER_VERSION } }))) await importInnVersion(INN_STARTER_VERSION, INN_STARTER);
  console.log(`Order statuses derived for ${await syncSeededOrderStatuses(prisma)} specific order(s).`);
  // Phase D2 — materialise the commercial registry (entitlement definitions,
  // plans) and give every organization an explicit commercial state. Idempotent.
  const boot = await ensureCommercialBootstrap(prisma);
  console.log(`Commercial bootstrap: registry + plans ensured; ${boot.orgsBootstrapped} organization(s) placed on the default plan.`);
  // Phase D3 — materialise SaaS pricing and give every organization a billing
  // account. Idempotent; never fabricates invoices or payment history.
  const bboot = await ensureBillingBootstrap(prisma);
  console.log(`Billing bootstrap: ${bboot.pricesCreated} plan price(s) ensured; ${bboot.accountsCreated} billing account(s) created.`);
  // Phase D7 — publish the canonical global workflow templates. Idempotent.
  const admin = await prisma.user.findUnique({ where: { email: "admin@demo.aarogya" }, select: { id: true } });
  if (admin) {
    const wf = await ensureWorkflowSeed(admin.id);
    console.log(`Workflow seed: ${wf.created} canonical workflow(s) published, ${wf.updated} updated to a new version.`);
    // Phase D8 — a demo org-level configuration override (idempotent).
    const firstOrg = await prisma.organization.findFirst({ select: { id: true }, orderBy: { createdAt: "asc" } });
    if (firstOrg) {
      const cfg = await ensureConfigSeed(admin.id, firstOrg.id);
      console.log(`Configuration seed: ${cfg.created} demo override(s) published.`);
    }
  }
  await printSummary();
}

/** Row counts for the main models, so a seed run ends with a quick sanity check. */
async function printSummary() {
  const counts: [string, number][] = [
    ["Users", await prisma.user.count()],
    ["  Scholar accounts", await prisma.user.count({ where: { email: { endsWith: "@demo.aarogya" } } })],
    ["  Hospital staff", await prisma.hospitalStaffProfile.count()],
    ["Organizations", await prisma.organization.count()],
    ["Facilities", await prisma.facility.count()],
    ["Departments", await prisma.department.count()],
    ["Beds", await prisma.bed.count()],
    ["Patients", await prisma.patient.count()],
    ["Encounters", await prisma.encounter.count()],
    ["Appointments", await prisma.appointment.count()],
    ["Lab orders", await prisma.labOrder.count()],
    ["Imaging orders", await prisma.imagingOrder.count()],
    ["Medication orders", await prisma.medicationOrder.count()],
    ["Tariffs", await prisma.tariff.count()],
    ["Inventory items", await prisma.item.count()],
    ["Synthetic cases", await prisma.clinicalCase.count()],
    ["Achievements", await prisma.achievement.count()],
  ];
  console.log("\nSeed summary:");
  for (const [label, n] of counts) console.log(`  ${label.padEnd(20)} ${n}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
