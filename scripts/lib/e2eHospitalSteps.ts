/**
 * Week 5 final — the hospital's side of the browser journeys
 * (e2e/ed-admission.spec.ts, e2e/medication-round.spec.ts, e2e/opd.spec.ts),
 * for the steps without a screen of their own, through the real services,
 * against the smoke database only (scripts/lib/e2eGuard.ts). Each command
 * prints one JSON line.
 *   patient <full name>        the facility record's id
 *   encounter <patientId>      the record's open encounter
 *   ed-arrival                 a new patient arrives in the ED (and a free ward bed for the admission)
 *   icu-ot <encounterId>       the admission moves to the ICU; a procedure in theatre, completed
 *   coverage <patientId>       the patient's insurance at the facility (so the bill is claimed)
 *   invoice <encounterId>      the final bill, issued (the worker drafts the claim)
 *   med-round                  an admitted patient with a dispensed medicine: a dose due now and one five hours late
 *   mar <orderId>              the order's doses and their statuses
 *   ward-device                Flagship 4d: an offline-enabled ward with a registered tablet, an admitted patient
 *                              assigned to the nurse (who is the ward's charge nurse), two doses due soon, a
 *                              controlled one, a task
 *   take-over-give <adminId>   the charge nurse takes a dose over from the tablet and gives it online
 *   ward-state <json>          the server's record: doses, vitals, the task, open conflicts
 *   scan-counter               Flagship 6: a Scan and Share counter at the facility, and its QR's path
 *   clinic-link <name>         Clinic first: the fixture patient claims the clinic record of that name, and opts into WhatsApp
 *   px-parent                  Patient experience: a parent (their own login) who gave the fixture patient VIEW on prescriptions
 *                              and labs, with a clinic prescription (Metformin, twice a day)
 *   px-sweep <HH:MM>           Patient experience: the reminder sweep at that India time today
 *   lab-doctor                 Labs: a verified doctor with no lab yet (sets one up in the browser)
 *   lab-tech <pathologist>     Labs: a technician at that pathologist's lab
 *   lab-visit                  Labs: the fixture patient's visit at the fixture clinic doctor's clinic
 *   lab-slot-today <booking>   Labs: the booking's slot moved to now
 *   lab-latest-booking <person> Labs: a person's latest booking
 *   lab-ensure                 Labs: a lab set up through the service (the family journey's)
 *   lab-bench <booking>        Labs: the lab accepts, collects, enters and releases a booking
 *   pilot-doctor               Clinic pilot: a verified doctor with no clinic yet (sets one up on a phone)
 *   pilot-second-doctor <fac>  Clinic pilot: a second doctor at that clinic (the critical alert's escalation)
 *   pilot-lab-critical <req>   Clinic pilot: the lab accepts the requisition, collects, enters FBS 480, releases
 *   pilot-escalate             Clinic pilot: the critical-alert sweep, 16 minutes on
 *   rx-old-strength <name>     Clinic pilot: that patient's orders as they were before strengths were saved (none)
 *   console-no-mfa             a console member with no authenticator app yet
 *   demo-reset                 Clinic pilot: a console admin resets the demo clinic (its login and one-time password)
 *   drain                      the outbox dispatched (consumers run now, as the worker would within a tick)
 */
import "./e2eGuard";
import { linkAccountForGate } from "./personFixture";
import { setOwnMessagingPreference } from "../../src/lib/messaging/preferences";
import { registerPatientAccount } from "../../src/lib/patient/selfRegistration";
import { setUpClinic } from "../../src/lib/clinic/setup";
import { registerWalkIn } from "../../src/lib/clinic/queue";
import { startVisit } from "../../src/lib/clinic/visit";
import { signPrescription } from "../../src/lib/clinic/prescriptions";
import { sweepReminders, TZ } from "../../src/lib/reminders/reminders";
import { appNow } from "../../src/lib/time/clock";
import { dayKey, zonedInstant } from "../../src/lib/time/zone";
import { clinicCtx, clinicDoctor, clinicStaff, platformVerifier, setupBody } from "./clinicFixture";
import { labCtx } from "./labFixture";

import { acceptRequisition } from "../../src/lib/lab/orders";
import { sweepCriticalAlerts } from "../../src/lib/lab/criticalAlerts";
import { resetDemoClinic } from "../../src/lib/clinic/demo";
import { setUpLab } from "../../src/lib/lab/setup";
import { acceptBooking, orderLabTests } from "../../src/lib/lab/orders";
import { labCatalogue } from "../../src/lib/lab/setup";
import { accessionView, enterLabResults, markCollected, receiveSamples, releaseAccession } from "../../src/lib/lab/results";
import { ensurePrimaryMembership } from "../../prisma/seedData/staffMembership";
import { registerAllConsumers } from "../../src/lib/runner/consumers";
import { dispatchPendingDomainEvents } from "../../src/lib/events/dispatcher";
import { readFileSync } from "node:fs";
import { prisma } from "../../src/lib/db";
import { registerPatient } from "../../src/lib/patient/registration";
import { registerEdArrival } from "../../src/lib/hospital/emergency";
import { transferWithinIcu } from "../../src/lib/hospital/icu";
import { createOperatingTheatre, requestSurgery, transitionSurgery, scheduleSurgery, startProcedure, completeProcedure } from "../../src/lib/hospital/surgery";
import { addPatientCoverage } from "../../src/lib/hospital/billing/coverage";
import { draftInvoiceForAccount, addChargeToInvoice, issueInvoice } from "../../src/lib/hospital/billing/invoices";
import { administerMedication, createMedicationOrder, verifyMedicationOrder, dispenseMedication } from "../../src/lib/hospital/medicationLifecycle";
import { generateAdministrationSchedule } from "../../src/lib/hospital/medicationSchedule";
import { sweepMedicationSchedule } from "../../src/lib/hospital/marSweep";
import { linkMedicationToItem, SYSTEM_ACTOR } from "../../src/lib/hospital/inventory/itemMedicationLink";
import { createAdjustment } from "../../src/lib/hospital/inventory/adjustment";
import type { E2eFixture } from "./e2eFixture";
import { PUNE } from "./e2eFixture";
import { INSURER, admissionFor } from "./insuranceFixture";
import { designateChargeNurse, overrideLease, registerWardDevice } from "../../src/lib/hospital/offline/service";
import { enableOfflineForGate } from "./offlineFixture";
import { countersWithQr, createCounter } from "../../src/lib/hospital/scanShare/service";
import { mockInsurerRespond } from "../../src/lib/insurance/cashless/service";

const out = (v: unknown) => console.log(JSON.stringify(v));

async function staffOf(email: string) {
  const u = await prisma.user.findUniqueOrThrow({ where: { email }, include: { hospitalStaffProfile: true } });
  return { userId: u.id, staffId: u.hospitalStaffProfile!.id };
}

async function main() {
  const [cmd, arg] = process.argv.slice(2);
  const f = JSON.parse(readFileSync(process.env.E2E_FIXTURE!, "utf8")) as E2eFixture;
  const doc = await staffOf(f.doctor.email);
  const run = `${f.tag}${Date.now().toString(36).slice(-4)}`;
  switch (cmd) {
    case "clinic-link": {
      // Clinic first: the fixture patient claims the record the clinic's walk-in made (the Patient experience PR's
      // claim flow; here through the gate helper) and opts into WhatsApp in the app.
      const user = await prisma.user.findUniqueOrThrow({ where: { email: f.patient.email }, select: { id: true } });
      const rec = await prisma.patient.findFirstOrThrow({ where: { fullName: arg, facility: { kind: "CLINIC" } }, orderBy: { createdAt: "desc" } });
      await linkAccountForGate(prisma, user.id, rec.id);
      await setOwnMessagingPreference(user.id, { channel: "WHATSAPP", optedIn: true });
      return out({ patientId: rec.id, facilityId: rec.facilityId });
    }
    case "px-parent": {
      // A parent with their own login, seen at a clinic; they gave their child (the fixture patient) VIEW on
      // prescriptions and labs (the household flow's result; its own journey is household.spec).
      const child = await prisma.personAccount.findFirstOrThrow({ where: { user: { email: f.patient.email } }, select: { personId: true } });
      const d = await clinicDoctor(await platformVerifier(), { name: `Dr. Family ${run}` });
      const facilityId = (await setUpClinic(d.userId, setupBody(`Family Clinic ${run}`))).facilityId;
      const name = `Kamla Devi ${run}`;
      const reg = await registerPatientAccount({ facilityId: PUNE, fullName: name, email: `px-parent-${run}@verify.aarogya`, passwordHash: "x", sex: "F", dob: new Date("1956-02-02") });
      if (reg.status !== "LINKED_NEW") throw new Error(reg.status);
      const parentPersonId = (await prisma.personAccount.findUniqueOrThrow({ where: { userId: reg.userId } })).personId;
      await prisma.person.update({ where: { id: parentPersonId }, data: { dataClassification: "SYNTHETIC" } });
      const ctx = await clinicCtx(d.userId, facilityId);
      const tok = await registerWalkIn(ctx, { fullName: name, sex: "FEMALE", ageYears: 70, phone: "9822200077" });
      await linkAccountForGate(prisma, reg.userId, tok.patientId);
      await prisma.proxyGrant.create({ data: { memberPersonId: parentPersonId, proxyPersonId: child.personId, basis: "MEMBER_CHOICE", status: "ACTIVE", grantedByPersonId: parentPersonId, permissions: ["VIEW", "BOOK"], categories: ["PRESCRIPTIONS", "LABS"] } });
      const vis = await startVisit(ctx, { tokenId: tok.tokenId });
      await signPrescription(ctx, vis.encounterId, { lines: [{ inn: "Metformin", strength: "500 mg", form: "TAB", dose: "1", frequency: "BD", days: 30, timing: "AFTER_FOOD" }] });
      return out({ name, personId: parentPersonId });
    }
    case "lab-doctor": {
      // Labs: a verified doctor (the pathologist to be) with the run's password and no lab yet: sets one up in the browser.
      const d = await clinicDoctor(await platformVerifier(), { name: `Dr. Path ${run}`, passwordHash: (await prisma.user.findUniqueOrThrow({ where: { email: f.patient.email }, select: { passwordHash: true } })).passwordHash });
      return out({ email: d.email });
    }
    case "lab-tech": {
      // Labs: a technician (also the phlebotomist) at the lab this pathologist set up, with the run's password.
      const path = await prisma.user.findUniqueOrThrow({ where: { email: arg }, select: { id: true, passwordHash: true } });
      const labId = (await prisma.facilityMembership.findFirstOrThrow({ where: { userId: path.id, isAdmin: true, facility: { kind: "LAB" } }, select: { facilityId: true } })).facilityId;
      const user = await prisma.user.create({ data: { email: `e2e-labtech-${run}-${Date.now().toString(36)}@verify.aarogya`, passwordHash: path.passwordHash, role: "LAB_TECHNICIAN", displayName: `Lab Tech ${run}` } });
      await prisma.hospitalStaffProfile.create({ data: { userId: user.id, displayRole: "Technician" } });
      await ensurePrimaryMembership(prisma, user.id, labId);
      return out({ email: user.email, labFacilityId: labId });
    }
    case "lab-visit": {
      // Labs: the fixture patient at the fixture clinic doctor's clinic (their linked record there), a visit started.
      const user = await prisma.user.findUniqueOrThrow({ where: { email: f.patient.email }, select: { id: true } });
      const personId = (await prisma.personAccount.findUniqueOrThrow({ where: { userId: user.id } })).personId;
      const d = await prisma.user.findUniqueOrThrow({ where: { email: f.clinic.doctor.email }, select: { id: true } });
      // The clinic journey (clinic.spec) sets up this doctor's clinic; run alone, set one up here.
      const clinicId = (await prisma.facilityMembership.findFirst({ where: { userId: d.id, isAdmin: true, facility: { kind: "CLINIC" } }, orderBy: { createdAt: "asc" }, select: { facilityId: true } }))?.facilityId
        ?? (await setUpClinic(d.id, setupBody(`Lab Order Clinic ${run}`))).facilityId;
      const ctx = await clinicCtx(d.id, clinicId);
      let link = await prisma.personPatientLink.findFirst({ where: { personId, facilityId: clinicId, status: "ACTIVE" }, select: { patientId: true } });
      if (!link) {
        const tok0 = await registerWalkIn(ctx, { fullName: `Lab Patient ${run}`, sex: "FEMALE", ageYears: 52, phone: "9822200088" });
        await linkAccountForGate(prisma, user.id, tok0.patientId);
        link = { patientId: tok0.patientId };
      }
      const tok = await registerWalkIn(ctx, { patientId: link.patientId });
      const vis = await startVisit(ctx, { tokenId: tok.tokenId });
      return out({ encounterId: vis.encounterId });
    }
    case "lab-order-at": {
      // Clinic pilot (d): the fixture clinic doctor orders fasting glucose at the lab this pathologist set up, for the
      // visit given ("<encounterId> <pathologist email>"); the lab accepts it in the browser.
      const [encounterId, pathEmail] = (arg ?? "").split(" ");
      const d = await prisma.user.findUniqueOrThrow({ where: { email: f.clinic.doctor.email }, select: { id: true } });
      const enc = await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId }, select: { facilityId: true } });
      const path = await prisma.user.findUniqueOrThrow({ where: { email: pathEmail }, select: { id: true } });
      const labId = (await prisma.facilityMembership.findFirstOrThrow({ where: { userId: path.id, isAdmin: true, facility: { kind: "LAB" } }, select: { facilityId: true } })).facilityId;
      const fbs = (await labCatalogue(labId)).tests.find((t) => t.code.endsWith("-FBS"))!;
      const req = await orderLabTests(await clinicCtx(d.id, enc.facilityId), encounterId, { labFacilityId: labId, catalogTestIds: [fbs.id] });
      return out({ requisitionId: req.id });
    }
    case "lab-slot-today": {
      // The booking's slot is tomorrow (the booking window): move it to now, so it's on the phlebotomist's day.
      await prisma.labBooking.update({ where: { id: arg }, data: { slotStart: new Date() } });
      return out({ moved: true });
    }
    case "lab-latest-booking": {
      // By person id, or by the login's email (its person).
      const personId = arg?.includes("@") ? (await prisma.personAccount.findFirstOrThrow({ where: { user: { email: arg } }, select: { personId: true } })).personId : arg;
      const b = await prisma.labBooking.findFirstOrThrow({ where: { personId }, orderBy: { createdAt: "desc" }, select: { id: true } });
      return out({ bookingId: b.id });
    }
    case "lab-new": {
      // Clinic pilot (d): a lab of its own for one journey (not the family journey's), its pathologist on the run's password.
      const name = `Centre Lab ${run}`;
      const passwordHash = (await prisma.user.findUniqueOrThrow({ where: { email: f.patient.email }, select: { passwordHash: true } })).passwordHash;
      const d = await clinicDoctor(await platformVerifier(), { name: `Dr. Centre Path ${run}`, passwordHash });
      await setUpLab(d.userId, { name, addressLines: ["9 Saket District Centre"], city: "New Delhi", pincode: "110017", homePincodes: [] });
      return out({ name, email: d.email });
    }
    case "lab-ensure": {
      // Labs: a lab to book at (the family journey's), set up through the real service; its name returned.
      const name = `Family Lab ${run}`;
      const passwordHash = (await prisma.user.findUniqueOrThrow({ where: { email: f.patient.email }, select: { passwordHash: true } })).passwordHash;
      const d = await clinicDoctor(await platformVerifier(), { name: `Dr. Family Path ${run}`, passwordHash });
      await setUpLab(d.userId, { name, addressLines: ["4 Hauz Khas Market"], city: "New Delhi", pincode: "110016", homePincodes: ["110016"] });
      // The pathologist signs in with the fixture password (perf:mobile measures the lab screens as them).
      return out({ name, email: d.email });
    }
    case "lab-bench": {
      // Labs: the lab runs a booking through the bench (its own journey is lab.spec): accept, collect, receive, enter
      // the value given for every test, and the pathologist releases.
      const b = await prisma.labBooking.findUniqueOrThrow({ where: { id: arg } });
      const admin = (await prisma.facilityMembership.findFirstOrThrow({ where: { facilityId: b.labFacilityId, isAdmin: true }, select: { userId: true } })).userId;
      const ctx = await labCtx(admin, b.labFacilityId);
      const acc = await acceptBooking(ctx, b.id);
      await markCollected(ctx, acc.accessionId);
      await receiveSamples(ctx, acc.accessionId);
      const view = await accessionView(ctx, acc.accessionId);
      await enterLabResults(ctx, acc.accessionId, { values: view.tests.map((x) => ({ orderId: x.orderId, value: "12.4" })) });
      await releaseAccession(ctx, acc.accessionId);
      return out({ accessionId: acc.accessionId });
    }
    case "pilot-doctor": {
      const passwordHash = (await prisma.user.findUniqueOrThrow({ where: { email: f.patient.email }, select: { passwordHash: true } })).passwordHash;
      const d = await clinicDoctor(await platformVerifier(), { name: `Dr. Pilot ${run}`, passwordHash });
      return out({ email: d.email });
    }
    case "pilot-second-doctor": {
      const passwordHash = (await prisma.user.findUniqueOrThrow({ where: { email: f.patient.email }, select: { passwordHash: true } })).passwordHash;
      return out({ email: (await clinicStaff(arg, "DOCTOR", passwordHash)).email });
    }
    case "pilot-lab-critical": {
      const r = await prisma.labRequisition.findUniqueOrThrow({ where: { id: arg }, select: { labFacilityId: true } });
      const admin = (await prisma.facilityMembership.findFirstOrThrow({ where: { facilityId: r.labFacilityId, isAdmin: true }, select: { userId: true } })).userId;
      const ctx = await labCtx(admin, r.labFacilityId);
      const acc = await acceptRequisition(ctx, arg);
      await markCollected(ctx, acc.accessionId);
      await receiveSamples(ctx, acc.accessionId);
      const view = await accessionView(ctx, acc.accessionId);
      await enterLabResults(ctx, acc.accessionId, { values: view.tests.map((x) => ({ orderId: x.orderId, value: "480" })) });
      await releaseAccession(ctx, acc.accessionId);
      return out({ accessionId: acc.accessionId });
    }
    case "pilot-escalate": {
      return out(await sweepCriticalAlerts({ now: new Date(appNow().getTime() + 16 * 60_000) }));
    }
    case "rx-old-strength": {
      return out(await prisma.medicationOrder.updateMany({ where: { patient: { fullName: arg } }, data: { strength: null } }));
    }
    case "console-no-mfa": {
      const passwordHash = (await prisma.user.findUniqueOrThrow({ where: { email: f.patient.email }, select: { passwordHash: true } })).passwordHash;
      const u = await prisma.user.create({ data: { email: `e2e-console-new-${run}-${Date.now().toString(36)}@verify.aarogya`, passwordHash, role: "AAROGYA_ADMIN", displayName: `Console new ${run}` } });
      await prisma.platformMember.create({ data: { userId: u.id, role: "PLATFORM_ADMIN" } });
      return out({ email: u.email });
    }
    case "demo-reset": {
      const u = await prisma.user.create({ data: { email: `e2e-console-${run}-${Date.now().toString(36)}@verify.aarogya`, passwordHash: "x", role: "AAROGYA_ADMIN", displayName: `Console ${run}` } });
      const m = await prisma.platformMember.create({ data: { userId: u.id, role: "PLATFORM_ADMIN" } });
      const r = await resetDemoClinic({ userId: u.id, role: "PLATFORM_ADMIN", memberId: m.id, email: u.email, displayName: u.displayName });
      return out({ email: r.email, password: r.password });
    }
    case "px-sweep": {
      const [h, m] = (arg ?? "09:05").split(":").map(Number);
      return out(await sweepReminders({ now: zonedInstant(dayKey(appNow(), TZ), h * 60 + m, TZ) }));
    }
    case "drain": {
      registerAllConsumers();
      for (let i = 0; i < 20; i++) if ((await dispatchPendingDomainEvents({ now: new Date(), batchSize: 500, maxDurationMs: 30_000 })).claimed === 0) break;
      return out({ drained: true });
    }
    case "patient": {
      const p = await prisma.patient.findFirstOrThrow({ where: { facilityId: PUNE, fullName: arg }, orderBy: { createdAt: "desc" } });
      return out({ patientId: p.id });
    }
    case "encounter": {
      const e = await prisma.encounter.findFirstOrThrow({ where: { patientId: arg, closedAt: null }, orderBy: { registeredAt: "desc" } });
      return out({ encounterId: e.id });
    }
    case "ed-arrival": {
      const name = `ED Smoke ${run}`;
      const patient = await registerPatient({ facilityId: PUNE, byUserId: doc.userId, fullName: name, sex: "F", ageYears: 58 });
      const ward = await prisma.ward.create({ data: { facilityId: PUNE, name: `E2E ward ${run}`, wardType: "GENERAL" } });
      const bed = await prisma.bed.create({ data: { facilityId: PUNE, wardId: ward.id, label: `E2E-W-${run}` } });
      const enc = await registerEdArrival({ facilityId: PUNE, patientId: patient.id, chiefComplaint: "Chest pain", arrivalMode: "AMBULANCE", registeredByStaffId: doc.staffId, byUserId: doc.userId });
      return out({ name, patientId: patient.id, encounterId: enc.id, bedId: bed.id, bedLabel: bed.label });
    }
    case "icu-ot": {
      const adm = await prisma.admission.findFirstOrThrow({ where: { encounterId: arg } });
      const enc = await prisma.encounter.findUniqueOrThrow({ where: { id: arg } });
      const icu = await prisma.ward.create({ data: { facilityId: PUNE, name: `E2E ICU ${run}`, wardType: "ICU" } });
      const icuBed = await prisma.bed.create({ data: { facilityId: PUNE, wardId: icu.id, label: `E2E-I-${run}`, icuCapable: true } });
      await transferWithinIcu({ admissionId: adm.id, toBedId: icuBed.id, facilityId: PUNE, reason: "deterioration", byUserId: doc.userId });
      const proc = await prisma.procedure.findUniqueOrThrow({ where: { facilityId_code: { facilityId: PUNE, code: "PTCA" } } });
      const ot = await createOperatingTheatre({ facilityId: PUNE, name: `E2E OT ${run}`, byUserId: doc.userId });
      const s = await requestSurgery({ facilityId: PUNE, patientId: enc.patientId, encounterId: enc.id, procedureId: proc.id, urgency: "URGENT", requestedByStaffId: doc.staffId, byUserId: doc.userId });
      await transitionSurgery({ surgeryId: s.id, facilityId: PUNE, to: "REVIEWED", actorStaffId: doc.staffId, byUserId: doc.userId });
      await transitionSurgery({ surgeryId: s.id, facilityId: PUNE, to: "APPROVED", actorStaffId: doc.staffId, byUserId: doc.userId });
      const at = new Date(Date.now() + 3 * 86_400_000 + Math.floor(Math.random() * 1000) * 60_000);
      await scheduleSurgery({ surgeryId: s.id, facilityId: PUNE, operatingTheatreId: ot.id, startAt: at, endAt: new Date(at.getTime() + (proc.typicalDurationMinutes ?? 60) * 60_000), schedulerStaffId: doc.staffId, byUserId: doc.userId });
      await startProcedure({ surgeryId: s.id, facilityId: PUNE, surgeonStaffId: doc.staffId, byUserId: doc.userId });
      await completeProcedure({ surgeryId: s.id, facilityId: PUNE, byUserId: doc.userId });
      return out({ surgeryId: s.id, icuBed: icuBed.label, theatre: ot.name });
    }
    case "coverage": {
      const c = await prisma.$transaction((t) => addPatientCoverage(t, { patientId: arg, payerId: INSURER, memberId: `E2E-${run}`, validFrom: new Date(Date.now() - 86_400_000), addedByUserId: doc.userId }));
      return out({ coverageId: c.id });
    }
    case "invoice": {
      const enc = await prisma.encounter.findUniqueOrThrow({ where: { id: arg } });
      // The worker posts the bed-day and theatre charges after their events; wait until none is pending.
      for (let i = 0; ; i++) {
        try {
          const inv = await prisma.$transaction(async (t) => {
            const draft = await draftInvoiceForAccount(t, { encounterId: enc.id, patientId: enc.patientId, facilityId: PUNE, generatedByUserId: doc.userId });
            for (const c of await t.charge.findMany({ where: { encounterId: enc.id, status: "POSTED", invoiceLine: null }, select: { id: true } })) await addChargeToInvoice(t, draft.id, c.id);
            return issueInvoice(t, draft.id, { byUserId: doc.userId });
          });
          return out({ invoiceId: inv.id, invoiceNumber: inv.invoiceNumber });
        } catch (err) {
          if (i > 30) throw err;
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
    }
    case "med-round": {
      const name = `Ward Smoke ${run}`;
      const patient = await registerPatient({ facilityId: PUNE, byUserId: doc.userId, fullName: name, sex: "M", ageYears: 71 });
      const A = await admissionFor(patient.id, PUNE, doc.staffId);
      const pharmacist = await staffOf(f.pharmacist.email);
      const pharmacy = await prisma.stockLocation.findFirstOrThrow({ where: { facilityId: PUNE, name: "Central Pharmacy" } });
      const drugName = `SmokeDrug${run}`;
      const item = await prisma.item.create({ data: { facilityId: PUNE, sku: `E2E-${run}`, name: drugName, category: "MEDICATION", baseUnit: "TABLET", reorderPoint: 0, reorderQuantity: 10 } });
      await prisma.$transaction((t) => linkMedicationToItem(t, SYSTEM_ACTOR, { target: { scope: "FACILITY", facilityId: PUNE }, drugName, itemId: item.id }));
      const lot = await prisma.itemLot.create({ data: { itemId: item.id, facilityId: PUNE, lotNumber: `E2E-LOT-${run}`, status: "ACTIVE", expiresAt: new Date("2030-01-01") } });
      await prisma.$transaction((t) => createAdjustment(t, { facilityId: PUNE, itemId: item.id, lotId: lot.id, locationId: pharmacy.id, quantityDelta: 10, reason: "FOUND", requestedByStaffId: pharmacist.staffId, actorUserId: pharmacist.userId, idempotencyKey: `e2e-${run}` }));
      const o = await createMedicationOrder({ facilityId: PUNE, encounterId: A.encounterId, patientId: patient.id, orderingStaffId: doc.staffId, drugName, dose: "1 tab", route: "PO", frequency: "OD", overrideReason: "smoke", byUserId: doc.userId });
      if (o.blocked) throw new Error("unexpected safety block");
      await verifyMedicationOrder(o.order.id, pharmacist.staffId, pharmacist.userId);
      await dispenseMedication({ medicationOrderId: o.order.id, pharmacistStaffId: pharmacist.staffId, quantity: 2, quantityUnit: "TABLET", dispensingLocationId: pharmacy.id, byUserId: pharmacist.userId });
      // This round: one dose due ten minutes ago, and one five hours ago that nobody recorded.
      await generateAdministrationSchedule(o.order.id, "STAT", 1, { from: new Date(Date.now() - 10 * 60_000) });
      await generateAdministrationSchedule(o.order.id, "STAT", 1, { from: new Date(Date.now() - 5 * 3_600_000) });
      // The runner's MAR sweep (as the worker runs it each tick): the unrecorded dose is now missed.
      await sweepMedicationSchedule();
      return out({ name, patientId: patient.id, orderId: o.order.id, drugName });
    }
    case "mar": {
      const rows = await prisma.medicationAdministration.findMany({ where: { medicationOrderId: arg }, orderBy: { scheduledAt: "asc" }, select: { status: true, scheduledAt: true, administeredByStaffId: true } });
      return out({ doses: rows.map((r) => ({ status: r.status, scheduledAt: r.scheduledAt.toISOString(), recorded: !!r.administeredByStaffId })) });
    }
    case "ward-device": {
      const nurse = await staffOf(f.nurse.email);
      const admin = { userId: doc.userId, facilityId: PUNE };
      const name = `Offline Smoke ${run}`;
      const patient = await registerPatient({ facilityId: PUNE, byUserId: doc.userId, fullName: name, sex: "F", ageYears: 64 });
      const ward = await prisma.ward.create({ data: { facilityId: PUNE, name: `E2E offline ward ${run}`, wardType: "GENERAL" } });
      const bed = await prisma.bed.create({ data: { facilityId: PUNE, wardId: ward.id, label: `E2E-OFF-${run}`, status: "OCCUPIED" } });
      const enc = await prisma.encounter.create({ data: { patientId: patient.id, facilityId: PUNE, type: "IPD", status: "ADMITTED", chiefComplaint: "offline smoke" } });
      await prisma.nursingAssignment.create({ data: { facilityId: PUNE, nurseStaffId: nurse.staffId, patientId: patient.id, encounterId: enc.id, bedId: bed.id, assignedByStaffId: doc.staffId } });
      await designateChargeNurse(admin, ward.id, { staffId: nurse.staffId });
      await enableOfflineForGate(admin, ward.id);
      const drugName = `OfflineDrug${run}`;
      const order = await prisma.medicationOrder.create({ data: { encounterId: enc.id, patientId: patient.id, drugName, dose: "1 tab", route: "PO", frequency: "TDS", orderedByStaffId: doc.staffId, status: "ACTIVE" } });
      const morphine = await prisma.medicationOrder.create({ data: { encounterId: enc.id, patientId: patient.id, drugName: "Morphine", dose: "5 mg", route: "PO", frequency: "QDS", orderedByStaffId: doc.staffId, status: "ACTIVE", isControlled: true } });
      const due = (orderId: string, min: number) => prisma.medicationAdministration.create({ data: { medicationOrderId: orderId, scheduledAt: new Date(Date.now() + min * 60_000), status: "DUE" } });
      const d1 = await due(order.id, 10);
      const d2 = await due(order.id, 25);
      const dc = await due(morphine.id, 15);
      const task = await prisma.task.create({ data: { facilityId: PUNE, title: `Reposition ${run}`, type: "GENERAL", source: "MANUAL", patientId: patient.id, encounterId: enc.id } });
      const device = await registerWardDevice(admin, { wardId: ward.id, label: `E2E tablet ${run}` });
      return out({ name, patientId: patient.id, encounterId: enc.id, deviceId: device.id, drugName, d1: d1.id, d2: d2.id, dc: dc.id, taskId: task.id, taskTitle: task.title });
    }
    case "cashless-admission": {
      // Flagship 5: a patient of their own (the fixture patient's coverage belongs to the 5c journey), admitted at Pune with verified insurance, a primary diagnosis and three hospital documents.
      const { registerPatientAccount } = await import("../../src/lib/patient/selfRegistration");
      const { hashPassword } = await import("../../src/lib/auth/password");
      const name = `Cashless Patient ${run}`;
      const email = `e2e-cashless-${run}@verify.aarogya`;
      const acc = await registerPatientAccount({ facilityId: PUNE, fullName: name, email, passwordHash: await hashPassword(f.password), sex: "M", dob: new Date("1979-05-05") });
      if (acc.status !== "LINKED_NEW") throw new Error(`cashless patient: ${acc.status}`);
      const personId = (await prisma.personAccount.findUniqueOrThrow({ where: { userId: acc.userId } })).personId;
      await prisma.person.update({ where: { id: personId }, data: { dataClassification: "SYNTHETIC", preferredLanguage: "en" } });
      const patientId = (await prisma.personPatientLink.findFirstOrThrow({ where: { personId, status: "ACTIVE" } })).patientId;
      await prisma.$transaction((t) => addPatientCoverage(t, { patientId, payerId: INSURER, memberId: `E2E-CL-${run}`, validFrom: new Date(Date.now() - 86_400_000), addedByUserId: doc.userId }));
      const a = await admissionFor(patientId, PUNE, doc.staffId);
      const diagnosis = `Acute appendicitis ${run}`;
      await prisma.diagnosis.create({ data: { patientId, encounterId: a.encounterId, diagnosis, type: "PRIMARY", diagnosedByStaffId: doc.staffId } });
      const docOf = (title: string) => prisma.clinicalDocument.create({ data: { facilityId: PUNE, patientId, encounterId: a.encounterId, type: "REPORT", title: `${title} ${run}`, uploadedByStaffId: doc.staffId, storageRef: `e2e/${run}/${title}` } });
      const [note, usg, estimate] = [await docOf("Admission note"), await docOf("Ultrasound abdomen"), await docOf("Cost estimate")];
      return out({ encounterId: a.encounterId, name, email, diagnosis, note: note.title, usg: usg.title, estimate: estimate.title });
    }
    case "cashless-insurer": {
      // The mock insurer answers the admission's open cashless request (the same path as a real callback).
      const a = JSON.parse(arg) as { encounterId: string; decision: "APPROVED" | "PARTIAL" | "QUERY" | "REJECTED"; approvedAmountMinor?: number; queryText?: string };
      const r = await prisma.cashlessRequest.findFirstOrThrow({ where: { encounterId: a.encounterId }, orderBy: { createdAt: "desc" } });
      const res = await mockInsurerRespond(PUNE, r.id, { decision: a.decision, approvedAmountMinor: a.approvedAmountMinor, queryText: a.queryText });
      return out({ requestId: r.id, ...res });
    }
    case "upload-sha": {
      // Flagship 5 (6c): the stored upload's checksum, by its title (the patient's own document).
      const d = await prisma.personDocument.findFirstOrThrow({ where: { title: arg }, orderBy: { uploadedAt: "desc" }, select: { sha256: true } });
      return out(d);
    }
    case "take-over-give": {
      const nurse = await staffOf(f.nurse.email);
      const N = { userId: nurse.userId, staffId: nurse.staffId, facilityId: PUNE };
      await overrideLease(N, { administrationId: arg, reason: "The tablet is out of range; given at the bedside" });
      await administerMedication({ administrationId: arg, status: "GIVEN", administeredByStaffId: nurse.staffId, byUserId: nurse.userId });
      return out({ given: arg });
    }
    case "ward-state": {
      const a = JSON.parse(arg) as { patientId: string; encounterId: string; d1: string; d2: string; taskId: string };
      const d1 = await prisma.medicationAdministration.findUniqueOrThrow({ where: { id: a.d1 }, select: { status: true, administeredAt: true } });
      const d2Given = await prisma.medicationAdministration.count({ where: { status: "GIVEN", OR: [{ id: a.d2 }, { offlineGivenForAdministrationId: a.d2 }] } });
      const vitals = await prisma.vital.findMany({ where: { encounterId: a.encounterId }, select: { hr: true, recordedAt: true } });
      const task = await prisma.task.findUniqueOrThrow({ where: { id: a.taskId }, select: { status: true } });
      const conflicts = await prisma.offlineConflict.findMany({ where: { patientId: a.patientId }, select: { kind: true, severity: true, status: true } });
      return out({ d1: { status: d1.status, administeredAt: d1.administeredAt?.toISOString() ?? null }, d2Given, vitals: vitals.map((v) => v.hr), task: task.status, conflicts });
    }
    case "scan-counter": {
      const code = `E2E-${run.toUpperCase().slice(-8)}`;
      await createCounter({ userId: doc.userId, facilityId: PUNE }, { code, label: `E2E counter ${run}` });
      const qr = (await countersWithQr(PUNE, "http://e2e.local")).find((c) => c.code === code)!;
      const u = new URL(qr.url);
      return out({ path: `${u.pathname}${u.search}`, label: `E2E counter ${run}` });
    }
    case "console-metrics": {
      // Console 2: three accounts with a rare app language (a group under 5), then the rollups, so the console has data.
      const { registerPatientAccount } = await import("../../src/lib/patient/selfRegistration");
      const { rollupDay } = await import("../../src/lib/platform/metrics/rollup");
      const rare = `z${run.slice(-4)}`;
      for (let i = 0; i < 3; i++) {
        const reg = await registerPatientAccount({ facilityId: PUNE, fullName: `Console Metrics ${i} ${run}`, email: `cm-${i}-${run}@e2e.aarogya`, passwordHash: "x", sex: "F", dob: new Date("1991-01-01") });
        if (reg.status === "LINKED_NEW") { const pid = (await prisma.personAccount.findUniqueOrThrow({ where: { userId: reg.userId } })).personId; await prisma.person.update({ where: { id: pid }, data: { preferredLanguage: rare, dataClassification: "SYNTHETIC" } }); }
      }
      await rollupDay(new Date());
      return out({ rare });
    }
    // ── Command centre (docs/PLATFORM_CONSOLE_DESIGN.md §16–19) ──
    case "cc-rollup": {
      // The rollups over the fixture's hospital activity (operations metrics), and the hospital to drill into.
      const { rollupDay } = await import("../../src/lib/platform/metrics/rollup");
      await rollupDay(new Date());
      const fac = await prisma.facility.findUniqueOrThrow({ where: { id: PUNE }, select: { organizationId: true, organization: { select: { name: true } } } });
      return out({ organizationId: fac.organizationId, name: fac.organization.name });
    }
    case "cc-single-owner-on": {
      // Single-owner mode for the passkey journey: every other live member is set aside (restored by cc-single-owner-off).
      const owner = await prisma.user.findUniqueOrThrow({ where: { email: f.commandCentre.owner.email }, select: { id: true } });
      const others = await prisma.platformMember.findMany({ where: { removedAt: null, userId: { not: owner.id } }, select: { id: true } });
      await prisma.platformMember.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { removedAt: new Date() } });
      return out({ setAside: others.map((o) => o.id) });
    }
    case "cc-single-owner-off": {
      const ids = JSON.parse(arg ?? "[]") as string[];
      await prisma.platformMember.updateMany({ where: { id: { in: ids } }, data: { removedAt: null } });
      await prisma.platformPendingAction.updateMany({ where: { status: "PENDING", mode: "SINGLE_OWNER" }, data: { status: "CANCELLED", decidedAt: new Date() } });
      return out({ restored: ids.length });
    }
    case "cc-dead-letter": {
      // One dead-lettered event (ids only on screen), for the event explorer's retry journey.
      const { emitDomainEvent } = await import("../../src/lib/events/emit");
      const { writeAuditRow, consoleEvent } = await import("../../src/lib/platform/audit");
      // A real console action (audit row and event together), whose event is then dead-lettered.
      const aggregateId = await prisma.$transaction(async (tx) => { const id = await writeAuditRow(tx, { actor: null, action: "e2e.dead-letter", outcome: "DONE" }); await emitDomainEvent(tx, { ...consoleEvent(id, { actor: null, action: "e2e.dead-letter", outcome: "DONE" }), type: "PlatformActionRecorded" });
        // Dead-lettered in the same transaction, so the running worker never claims it as pending.
        await tx.domainEventOutbox.updateMany({ where: { aggregateId: id }, data: { status: "DEAD_LETTER", lastErrorCode: "E2E" } }); return id; });
      const ev = await prisma.domainEventOutbox.findFirstOrThrow({ where: { aggregateId }, select: { eventId: true } });
      await prisma.domainEventOutbox.update({ where: { eventId: ev.eventId }, data: { status: "DEAD_LETTER", lastErrorCode: "E2E" } });
      return out({ eventId: ev.eventId, aggregateId });
    }
    case "cc-schedule-due": {
      // A schedule made in the browser, run now as the hourly job would: its report lands in the archive.
      const { runDueSchedules } = await import("../../src/lib/platform/reports/service");
      const sched = await prisma.platformReportSchedule.findFirstOrThrow({ where: { active: true, ...(arg ? { id: arg } : {}) }, orderBy: { createdAt: "desc" }, select: { id: true } });
      await prisma.platformReportSchedule.update({ where: { id: sched.id }, data: { nextRunAt: new Date(Date.now() - 60_000) } });
      await runDueSchedules();
      const r = await prisma.platformReport.findFirstOrThrow({ where: { scheduleId: sched.id }, orderBy: { createdAt: "desc" }, select: { id: true } });
      return out({ reportId: r.id });
    }
    default:
      throw new Error(`unknown step ${cmd}`);
  }
}

main().then(() => prisma.$disconnect()).catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
