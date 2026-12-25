# Aarogya Clinic: design

- **Status:** Design, 2026-12-06 (clinic-first Phase 0, `docs/CLINIC_FIRST_PLAN.md`). Built on branch `clinic/…` after this is reviewed.
- **For:** solo doctors and clinics of up to 10 doctors, in Delhi first.
- **Builds on:**
  - the provider model (`docs/PROVIDER_MODEL_DESIGN.md`);
  - the doctor network (`docs/DOCTOR_NETWORK_DESIGN.md`);
  - consent sharing (`docs/CONSENT_SHARING_DESIGN.md`);
  - the Hospital OS services for encounters, vitals, notes, problems, medication orders, lab orders, invoices and inventory (used, never changed);
  - messaging (`docs/MESSAGING_DESIGN.md`).

## 1. Goals and budgets

Budgets are counted in a user's actions (taps, typed fields, screens) on the real path, in the browser journey (`e2e/clinic.spec.ts`, with `e2e/actions.ts`), not in machine time:
- **Set-up to the first patient:** at most 12 typed fields and 6 screens. A verified doctor makes a working clinic (name, address, PIN, location by one tap; timings and fee start from defaults) and registers a walk-in.
- **Registering a walk-in:** at most 4 typed fields (what was typed in the search becomes the name or mobile).
- **A new prescription for a common medicine:** at most 5 taps plus the medicine search. A tablet in its listed strength starts at a dose of 1, and the doctor's own last choice for a medicine fills the line.
- **A repeat prescription for a returning patient:** at most 3 taps and no typing: "Start visit", "Repeat last", "Sign and print".
- **Phone-first:** every screen works at 360 px, on a mid-range Android phone over slow 4G (perf:mobile).
- **Prints:** prescription, lab requisition and receipt on the clinic's letterhead, A5 and A4.
- **Delivers:** the prescription reaches the patient's app and, if they opted in, a WhatsApp or SMS notice.

**Non-goals:** wards, beds, theatre, insurance claims, tariffs and charge capture, departments, anything the Hospital OS does for a hospital. A clinic that needs them upgrades (`docs/PROVIDER_MODEL_DESIGN.md` §5).

## 2. Screens

All under `/clinic`, one app shell with a bottom bar on phones (Today, Patients, Rx, More) and the facility switcher in the header.

| Screen | Who | What |
|---|---|---|
| **Set up** `/clinic/setup` | A verified doctor | 4 steps, each one screen: (1) clinic name and address (pin on a map, or pincode); (2) timings: days and sessions, slot length; (3) fee and payment modes (cash, UPI marked by hand, the clinic's own gateway later); (4) rooms (optional, default "Room 1"). Then "Open the clinic". Staff are invited later from More → Staff. Letterhead defaults from the name, address and the doctor's registration |
| **Today** `/clinic` | Everyone | The day's queue: tokens (walk-ins and appointments, in arrival order), who is in which room, waiting count. One button: "New walk-in" |
| **New walk-in / register** | Front desk, doctor | Phone number first. If the clinic already has the patient, pick them. Otherwise name, age or date of birth, sex: a new facility record. "Link to their Aarogya account" sends the existing verified-linking code to that phone (optional, never required to be seen). Gives a token (`A-07`) |
| **Appointments** | Front desk, doctor | The day's and the week's slots on the booking engine; book, reschedule, cancel, mark arrived (gives a token) |
| **Consultation** `/clinic/visit/[id]` | Doctor | One scrolling screen: the patient header (age, sex, allergies the clinic knows); **shared history** (only through a live share; otherwise one button "Ask for their record" → §5); vitals (BP, pulse, temperature, SpO₂, weight; all optional); a short note; diagnosis (pick or type); **prescription** (§4); lab tests (§6); follow-up date; "Finish visit" |
| **Prescription print** | Doctor, front desk | The clinic's letterhead, A5 by default, with the signed-PDF QR check |
| **Patients** | Doctor, front desk | Search the clinic's own patients by phone or name; their visits at this clinic |
| **Billing** | Front desk, doctor | A receipt per visit: the consultation fee plus any extra lines; paid by cash, UPI (marked by hand, with the last 4 of the UPI reference if given) or the clinic's gateway; print or send |
| **Pharmacy** (hidden until turned on) | Pharmacist, doctor | Stock (add a batch with expiry), dispense against a prescription, expiring in 30 days |
| **Day close** | Doctor, front desk | Today's visits, receipts by mode, totals, unpaid; "Close the day" locks the day's receipts (a correction is a new receipt) |
| **Reports** | Clinic admin | Visits, new patients, prescriptions, lab orders and collections by day, week and month |
| **Profile and booking link** | Doctor | The public profile (from the directory) and a public booking page `/d/[slug]`: next slots at each clinic, booking with sign-in |
| **More** | Clinic admin | Staff (invite by phone or email, role, remove), timings, fee, rooms, letterhead, AI (off by default), pharmacy (off by default), messaging templates preview |

## 3. Data model

The clinic writes the Hospital OS's own models (an `Encounter` of type OPD per visit, `Vital` rows, a `ClinicalNote`, `Problem` diagnoses, `MedicationOrder` prescriptions, `Invoice`/`Payment` receipts, `QueueEntry` for the doctor's queue). New tables only where none exists. All facility-owned (carry `facilityId`), with row-level security.

```prisma
model ClinicSettings {            // one per CLINIC facility
  facilityId @id, letterhead Json (name, address lines, phone, registration lines; no logo upload at first),
  tokenPrefix String @default("A"), pharmacyEnabled Boolean @default(false),
  paperSize ClinicPaperSize @default(A5), setupCompletedAt DateTime?, version Int
}
model ClinicRoom      { id, facilityId, name, active }
model ClinicToken     { id, facilityId, day (India date), number Int, queueEntryId @unique, patientId, roomId?, @@unique([facilityId, day, number]) }
model RxFavourite     { id, facilityId, staffId, label, items Json (structured lines, §4), useCount, lastUsedAt }   // per doctor per clinic
model FollowUp        { id, facilityId, patientId, encounterId, dueOn Date, status DUE | DONE | CANCELLED, reminderSent Boolean }
model ClinicDayClose  { id, facilityId, day, closedByStaffId, totals Json (counts and sums by mode), @@unique([facilityId, day]) }
model BrandMedicine   { id, brand, innName, strength?, form?, reviewStatus PENDING_PHARMACIST_REVIEW | REVIEWED }   // platform-scoped reference
```

- **Tokens** are per clinic per India day, allocated under an advisory lock (one number, never twice).
- **Favourites** belong to a doctor at a clinic (a doctor's favourites don't leak to another clinic's data, though they hold no patient data).
- **Follow-ups** are clinic data; the reminder goes to the patient through messaging, with the patient's consent (§8).

## 4. Prescriptions

- **Lines are structured:** medicine (INN, optional brand), strength, form, dose (number + unit), frequency (a closed list: OD, BD, TDS, QID, HS, SOS, weekly, or "every N hours"), timing (before or after food), duration (days), and an optional instruction. Each maps onto `MedicationOrder`'s existing structured fields (`doseValue`, `doseUnit`, `frequency`, `timing`, `durationDays`, `strengthValue`, `formulation`).
- **Medicine search:** NLEM 2022 and the WHO INN list (`src/lib/medicines`), plus `BrandMedicine` (common brands mapped to their INN; pending pharmacist review). Typing a brand shows "Brand (INN)". A name not in the lists is allowed, marked "not in the list".
- **Allergy check:** the clinic's recorded allergies against the INN, as the Hospital OS's check does today. A conflict needs a reason to override.
- **One-tap repeat:** "Repeat last" (this patient's last prescription at this clinic) or a favourite fills every line; the doctor can change any line. Then "Sign".
- **Signing** creates the `MedicationOrder`s and a `ClinicalDocument` of type PRESCRIPTION (the existing signed PDF with a QR check) in one transaction, with their events.
- **Printing** uses the letterhead: the INN first, then the brand in brackets; dose, frequency and duration written out in English and, if the patient's language is set, also in that language (machine translation, pending review).
- **Delivery:** the patient's app shows it at once if the record is linked to a Person; a WhatsApp or SMS notice goes out per §8.

**The repeat budget,** counted in the browser journey: "Start visit" → "Repeat last" → "Sign and print": 3 taps, no typing.

## 5. Consent and access

- **A clinic sees its own records of the patient.** Its encounters, prescriptions and bills are its own data, as a hospital's are.
- **Anything else needs a share** (`docs/CONSENT_SHARING_DESIGN.md`): a code the patient gives, an approved access request, or a booking share. The consultation screen shows only what the share allows, and every read goes through `personAccess` / `resolveShare` and is written to the person's access log.
- **"Ask for their record" in one tap:**
  - **If the patient has the app:** an access request (the default categories, 24 hours) to their phone; they approve in the app.
  - **If not,** or if they'd rather: a one-time code to the patient's own verified phone. They read it out and the doctor enters it. That creates the same share as a code share. Staff never tick consent on the patient's behalf.
- **No consent means no history:** the screen shows "No shared record" and the clinic's own visits only.
- **The doctor's own record:** never through the clinic tools (the same-human rule, `src/lib/doctors/self.ts`).

## 6. Lab orders

- The doctor picks tests (an Aarogya lab's catalogue, or free text when printing).
- **To an Aarogya lab:** the patient chooses the lab (or home collection). Consent by app approval or a phone code, as in §5, creates the `LabRequisition` (SENT) and the LAB_ORDER share for results (`docs/PROVIDER_MODEL_DESIGN.md` §6–7).
- **Printed for any lab:** a requisition on the letterhead; no data leaves the clinic.
- **Results:** when the lab releases, the doctor sees "Reported" on the visit and, through the share, the result. A critical value raises an alert in the clinic (§9).

## 7. Billing and the pharmacy

- **A receipt per visit** (an `Invoice` with lines, and one `Payment` per mode). Modes:
  - CASH;
  - UPI_MANUAL (marked by hand; never a UPI collect from Aarogya);
  - the clinic's own gateway account (the 5c facility gateway; Aarogya never holds the money).
- **Day close** totals receipts by mode and locks the day. A later correction is a refund receipt, not an edit.
- **The pharmacy is off by default.** When the clinic admin turns it on, stock and dispensing reuse the Hospital OS inventory and `DispensingRecord` with a single location. Dispensing is only against a signed prescription line; expiring stock (30 days) is listed; an expired batch can't be dispensed.

## 8. Follow-ups and messages

- **A follow-up date** creates a `FollowUp`. The day before, the patient is reminded through messaging **only if they opted in** to reminders from this clinic. The message carries no clinical detail.
- **Prescription notice:** "You have a new prescription" and a link (`docs/MESSAGING_DESIGN.md`). The app shows it in full.

## 9. Events

All FACILITY scope, ids and closed codes only, v1:

| Event | Payload |
|---|---|
| `ClinicSetUp` | `facilityId, doctorId, steps[]` |
| `ClinicSettingsChanged` | `facilityId, fields[]` |
| `ClinicStaffInvited` / `ClinicStaffChanged` | `facilityId, membershipId, role, from?, to` |
| `ClinicTokenIssued` | `facilityId, tokenId, queueEntryId, source (WALK_IN, APPOINTMENT)` |
| `ClinicVisitFinished` | `facilityId, encounterId, prescriptionLines, labTests, followUp` (counts and booleans) |
| `PrescriptionSigned` | `facilityId, documentId, encounterId, lines, repeated (NONE, LAST, FAVOURITE)` |
| `RxFavouriteChanged` | `facilityId, favouriteId, staffId, action` |
| `ClinicConsentRequested` | `facilityId, patientId, method (APP, PHONE_CODE), outcome` |
| `FollowUpChanged` | `facilityId, followUpId, from, to` |
| `ClinicReceiptIssued` | `facilityId, invoiceId, modes[]` |
| `ClinicDayClosed` | `facilityId, day, receipts` |
| `ClinicPharmacyChanged` | `facilityId, enabled` |
| `ActiveFacilitySwitched` (PLATFORM, INTERNAL) | `userId, toFacilityKind` |

Plus the Hospital OS's own events for the models it writes (encounter, orders, invoices), emitted by the same services.

## 10. AI

The visit brief and chart Q&A work as today, under the same rules:
- only within a share or the clinic's own record;
- cited and labelled;
- "no record found" rather than guessing;
- the AI never writes.

**Off by default per clinic:** set-up writes a `FacilityAiSwitch` row with `enabled = false`; the clinic admin turns it on, with a reason, audited. The "AI never writes" gate is extended to the clinic routes.

## 11. Gates and journeys

| Gate | Proves |
|---|---|
| `verify-postgres-clinic-setup` | Set-up makes a CLINIC facility, settings, a room, schedule blocks and the AI off row, each with its event; a second set-up is refused; the 10-doctor limit |
| `verify-postgres-clinic-tenancy` | Clinic B never sees clinic A's rows, by every route (a canary in every table); the same doctor at two clinics sees only the active clinic's data; the switcher refuses a clinic they aren't in |
| `verify-postgres-clinic-consent` | No share: no history (zero tolerance); a phone code or an app approval gives exactly the share; every read logged; the same-human rule |
| `verify-postgres-clinic-prescriptions` | Structured lines map onto `MedicationOrder`; a repeat equals the source; the allergy conflict needs a reason; the PDF and its QR; the event in the transaction; the delivery notice per opt-in, with no clinical detail |
| `verify-postgres-clinic-billing` | Receipts by mode, day close totals and lock, a correction as a new receipt; no Aarogya account ever receives money |
| `verify-postgres-clinic-pharmacy` | Hidden when off; dispense only against a signed line; an expired batch refused |
| Extended | tenancy sweep (clinic routes), "AI never writes" (clinic AI routes), console canary crawl (clinic aggregates), record-access logging |

**Browser journeys** (`e2e/clinic.spec.ts`), timed:
1. A doctor sets up a clinic within its action budget (at most 12 typed fields and 6 screens to the first patient).
2. They see a walk-in.
3. They write a repeat prescription in at most 3 taps, with no typing.
4. They print it.
5. The patient receives it in the app and by (mock) WhatsApp.
6. A solo doctor at two clinics sees only each clinic's data in each.

## 12. Decisions taken for you

1. A clinic visit is a Hospital OS OPD encounter; prescriptions are `MedicationOrder` + a signed PRESCRIPTION document. Nothing is a clinic-only copy.
2. Consent at the desk: an app approval or a code to the patient's own phone; never ticked by staff.
3. AI off by default per clinic; pharmacy off by default.
4. Brands map to INN; the INN prints first; brand data pending pharmacist review.
5. Allergy conflicts only; no new decision support.
6. Day close locks receipts; corrections are new receipts.
7. Up to 10 doctors per clinic facility.
8. The public booking page shows only directory data; booking needs sign-in.
