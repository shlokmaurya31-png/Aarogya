# Provider model: clinics and labs in the tenancy model

- **Status:** Design, 2026-12-06 (clinic-first Phase 0, `docs/CLINIC_FIRST_PLAN.md`).
- **Builds on:** `docs/ARCHITECTURE.md` §2 (two kinds of tenant), `docs/PERSON_IDENTITY_DESIGN.md`, `docs/DOCTOR_NETWORK_DESIGN.md` (§5, §14.3: the doctor's own clinic is a Facility in their own Organization), the tenant context (`src/lib/auth/tenantContext.ts`).

## 1. The rule

**A clinic and a lab are facilities.** They use the same tenancy as a hospital: an `Organization`, one or more `Facility` rows, staff with `FacilityMembership`, and every facility-owned row carrying `facilityId`. There is no second tenancy model, so every existing guard applies unchanged:
- the tenancy sweep;
- access filters in SQL;
- the access resolver and record-access logging;
- row-level security;
- the console's aggregates.

What's new is a **facility kind** and the surfaces built for each kind.

## 2. Facility kinds

```prisma
enum FacilityKind { HOSPITAL CLINIC LAB COLLECTION_CENTRE }

model Facility {
  // …existing fields…
  kind FacilityKind?   // null: a facility made before this change (the Hospital OS)
}
```

- **Additive, no guess.** Existing rows aren't guessed at. The migration sets `CLINIC` only where it is a fact: a facility that is the `facilityId` of an active `PracticeLocation` of kind `CLINIC` (made by `addClinicLocation`). Every other existing row stays `null`, and code reads `null` as `HOSPITAL` (`facilityKindOf()`), which is what every one of them is today.
- **New facilities set it.** Clinic set-up writes `CLINIC`, lab set-up `LAB` or `COLLECTION_CENTRE`, and hospital provisioning `HOSPITAL`.
- **The kind chooses the surface, not the rules.** A CLINIC's staff land on `/clinic`, a LAB's on `/lab`, and a HOSPITAL's on the Hospital OS. Permissions still decide everything.

## 3. Organisations

| Provider | Organization | Facilities |
|---|---|---|
| Solo doctor | The doctor's own (made at clinic set-up) | One CLINIC |
| Clinic of up to 10 doctors | The clinic's | One CLINIC (more clinics later are more facilities) |
| Standalone lab | The lab's | One LAB per processing branch; one COLLECTION_CENTRE per collection point |
| Hospital | Unchanged | HOSPITAL |

**A collection centre** belongs to the lab's organisation and sends its samples to a named processing LAB facility (`LabRoute`, §6). It never holds results of its own: it collects, labels and dispatches.

## 4. One doctor, several places

- **One professional identity:** one login, one `DoctorProfile`, one `HospitalStaffProfile`, linked to each place by a `FacilityMembership`. A doctor at two clinics and a hospital has three memberships and one profile.
- **Separate data per tenant.** Every clinical row the doctor writes carries the facility they wrote it in. Their access at clinic A gives nothing at clinic B: a patient seen at both has two facility records, one per clinic, each linked to the same Person only through verified linking.
- **Records move only through the patient.** For clinic B to read what clinic A wrote, the patient shares it (a code, an approved request, a booking share). Being the same doctor in both places opens nothing. The share is checked on every read.
- **Switching in one tap.** The doctor's session carries an **active facility** (`UserSession.activeFacilityId`), chosen from their ACTIVE memberships by a switcher in the clinic header. Every clinic route resolves the facility from it through `resolveTenantContext` with `requestedFacilityId`, which refuses one they have no standing in. The switch is audited and changes no data; a session without one uses the home facility, as today.
- **The tests:** the tenancy sweep runs every clinic route as each of the doctor's clinics; the gate `verify-postgres-clinic-tenancy` has the same doctor write at clinic A and read at clinic B, and must see nothing (zero tolerance, canaries in every table the clinic writes).

## 5. Upgrading a clinic to the Hospital OS

The clinic was a full facility from day one, so the upgrade moves no data:
1. A console action (two-person, `FACILITY_KIND_CHANGE`) sets `kind = HOSPITAL` and grants the Hospital OS entitlements to the organisation.
2. Its staff now land on the Hospital OS, which already reads every row the clinic wrote: the same `Patient`, `Encounter`, `MedicationOrder`, `LabOrder`, `Invoice` and `QueueEntry` tables.
3. The clinic's own rows (favourites, tokens, follow-ups, receipts; `docs/CLINIC_DESIGN.md` §3) stay and stay readable; the Hospital OS ignores what it doesn't use.

**That is why the clinic writes the Hospital OS's own models** wherever one exists (encounters, medication orders, lab orders, vitals, notes, problems, invoices), and adds a table only for what the Hospital OS has no model for.

## 6. Labs and the cross-tenant order

A lab test ordered at a clinic and done at a lab crosses two tenants. Nothing else in Aarogya does, so it gets its own model, which carries only what the lab needs and nothing of the record.

```prisma
model LabRequisition {           // owned by the ORDERING facility
  id, orderingFacilityId, orderingStaffId, patientId, personId?, encounterId,
  labFacilityId?                 // null: printed for any lab
  status   DRAFT | SENT | ACCEPTED | DECLINED | SAMPLE_COLLECTED | REPORTED | CANCELLED
  tests    LabRequisitionTest[]  // catalogue codes of the chosen lab, or free-text names when printed
  consentMethod  PATIENT_APP | PHONE_CODE | PRINTED_ONLY
  resultShareId? // the LABS share to the ordering doctor (§7)
}
model LabAccession {             // owned by the LAB facility
  id, labFacilityId, requisitionId? @unique, bookingId? @unique, patientId (the lab's own record), …
}
```

- **The ordering side** owns the requisition, in its own facility.
- **The lab side** owns its accession, its `Patient` record of the person, its specimens and its results, in its own facility, using the Hospital OS lab models (`LabOrder`, `Specimen`, `LabResult`, `LabReferenceRange`).
- **Between them** passes only:
  - the tests;
  - the ordering doctor's name;
  - the patient's demographics needed to identify a sample (name, age, sex, phone);
  - the requisition's status.

  The lab reads a requisition through `labInbox` (`docs/LAB_DESIGN.md`), which filters in SQL to `labFacilityId = the lab's facility`. The clinic reads the lab's status through its own requisition row, which the lab's service updates in the same transaction as its own change, with both events.
- **The lab's Patient record** is created from the requisition and linked to the Person by the patient's own action: the consent that sent the order (an app approval or a code to the patient's verified phone) is a verified linking event. Never a match on name or phone.
- **Collection centres** route to a processing lab: `LabRoute { collectionFacilityId, labFacilityId }` in one organisation only.

## 7. How results reach the patient and the doctor

- **The patient:** the lab's released, verified results belong to the lab's facility record, which is linked to the patient's Person. They appear in the patient's history like any linked facility's results, labelled **verified** and with the lab's name, with the report PDF.
- **The ordering doctor:** only through a share. When the patient consents to the order, a `RecordShare` of kind `LAB_ORDER` is created with:
  - recipient: the ordering doctor at the ordering facility;
  - categories: LABS only;
  - records: the lab's record of the patient (added when the lab accepts);
  - scope: that requisition's results only (`labRequisitionId` on the share);
  - validity: 30 days.

  The patient sees it with their other shares and can end it. Without it, the doctor sees the status ("reported") and nothing else.
- **Critical values** alert the ordering doctor (an event, then a clinic notification) with no value in it; opening the result goes through the share.

## 8. Roles and permissions

Existing roles are reused wherever one fits, so the Hospital OS's permission table doesn't change. Two roles are new (additive enum values), with permission sets in `src/lib/auth/permissions.ts`:

| Role | Where | Reads records? |
|---|---|---|
| `DOCTOR` (existing) | CLINIC, HOSPITAL | yes |
| `FRONT_DESK` (existing) | CLINIC (registration, queue, appointments), LAB and COLLECTION_CENTRE (orders, bookings) | demographics only |
| `BILLING_STAFF` (existing) | CLINIC, LAB | bills only |
| `PHARMACIST` (existing) | CLINIC with the pharmacy on | prescriptions to dispense |
| `LAB_TECHNICIAN` (existing) | LAB | results |
| `PHLEBOTOMIST` (new) | LAB, COLLECTION_CENTRE | demographics and collection tasks |
| `PATHOLOGIST` (new) | LAB | results (verifies and releases) |
| Facility admin (`FacilityMembership.isAdmin`, existing) | Clinic admin, lab admin | what their role reads |

- **MFA:** every role that can read records or results needs MFA, computed from the permission table as today (security wave 2); passkeys are offered to all.
- **The clinic admin and the lab admin are facility admins,** as for the doctor's clinic today.
- **A small clinic's assistant does several jobs:** at a CLINIC facility, FRONT_DESK may also issue clinic receipts and close the day (`clinic:bill`, `clinic:closing`). These are new permissions that only the clinic routes check, so the role's Hospital OS permissions don't change.

## 9. Row-level security and the sweep

- Every new table gets row-level security, deny by default, like every other (`verify-postgres-public-api-roles`).
- Every new facility-owned table joins the tenancy sweep's `SEGMENT_MODELS` for its `[id]` routes.
- Person-scoped tables join `PERSON_SCOPED_MODELS` and the merge re-pointing.

## 10. The console

New tenant kinds appear in the console as **aggregates only**:
- clinics, labs and collection centres by status and city;
- prescriptions, lab orders through Aarogya, reports delivered and messages sent, per day;

all with "<5" suppression. The canary crawl is extended to every new console response. No patient, prescription, result or message text ever reaches the console.

## 11. Decisions taken for you

1. Clinics and labs are facilities with a kind; one tenancy model.
2. `Facility.kind` is nullable; `null` reads as HOSPITAL; only proven clinics are back-filled.
3. One professional identity per doctor; data per facility; nothing moves except through the patient.
4. The active facility lives on the session and is checked against memberships on every request.
5. The cross-tenant lab order is a requisition (ordering side) and an accession (lab side), passing demographics and tests only.
6. The ordering doctor sees results only through a LAB_ORDER share, LABS only, 30 days.
7. The clinic writes Hospital OS models wherever they exist, so the upgrade needs no data migration.
