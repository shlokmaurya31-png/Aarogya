# Clinic first: audit, build order and open questions

- **Status:** Phase 0 of the clinic-first go-to-market (2026-12-06), branch `design/clinic-first`. Docs only.
- **Strategy:** Delhi first: small clinics, independent doctors, labs and patients. Hospitals come later. The Hospital OS is parked: no new features, only the security or bug fixes it needs, and nothing here may break it.
- **The designs:**
  - `docs/PROVIDER_MODEL_DESIGN.md`: clinics and labs in the tenancy model;
  - `docs/CLINIC_DESIGN.md`: Aarogya Clinic;
  - `docs/LAB_DESIGN.md`: Aarogya Lab;
  - `docs/PATIENT_EXPERIENCE_DESIGN.md`: the patient app, finished and unified;
  - `docs/MESSAGING_DESIGN.md`: WhatsApp, SMS and the app.

## 1. The growth loop

1. A doctor (solo, or in a clinic of up to 10 doctors) sees a patient in Aarogya Clinic and orders a lab test through it.
2. The lab gets the order (and the business) in Aarogya Lab. That is why labs join.
3. The lab's verified report lands in the patient's history by itself, and with the patient's consent in the ordering doctor's.
4. The patient finds the app useful, adds family, and brings the record to the next doctor, who joins to read it.

Separately, a patient can pull hospital records through ABDM with consent, without the hospital using Aarogya.

**Simplicity budgets, measured by timed browser checks:**

| Budget | Measure |
|---|---|
| Clinic set-up | At most 12 typed fields and 6 screens from a verified doctor's sign-in to the first patient's token (was: under 10 minutes; budgets are now counted in actions, see `AGENTS.md`) |
| Repeat prescription | At most 3 taps and no typing from the Today board to a signed prescription (was: under 30 seconds) |
| Slow phones | perf:mobile budgets (mid-range Android profile, slow 4G throttling) on every new patient and clinic screen |
| Printing | Every prescription, requisition, receipt and report prints from the browser on A4 and A5 |
| Delivery | A prescription and a report reach the patient in the app, and a notice reaches them by WhatsApp or SMS |

## 2. The audit: what exists

Legend: **exists** (usable as is), **extend** (the core is there; this work adds to it), **new** (nothing to build on).

### 2.1 Foundations

| Requirement | Status | What is there today |
|---|---|---|
| Doctor identity, verification, verified badge | exists | `DoctorProfile`, `DoctorVerificationCase`, manual check by the platform (`src/lib/doctors/verification.ts`), 48-hour target |
| Doctor public profile and directory search | exists | `src/lib/doctors/directory.ts`; patient search at `/patient/doctors` |
| Doctor's own clinic as a tenant | extend | `addClinicLocation` creates an `Organization` + `Facility` + department + the doctor's staff profile and admin membership (`src/lib/doctors/locations.ts`). There's no facility kind, no set-up flow beyond fee and point, no timings screen, no staff invitations |
| Doctor at several places | extend | One `HospitalStaffProfile` per login with `FacilityMembership` rows at many facilities (`tenantContext.ts`). Routes act in the home facility unless a facility is requested; there's no one-tap switcher for clinic staff |
| Booking engine | exists | `DoctorScheduleBlock`, `getAvailableSlots`, `bookAppointmentTx` under a per-doctor lock; directory booking with a BOOKING share |
| Public booking link | new | The directory profile exists only inside the patient app; there's no public page per doctor |
| Register a patient with verified linking | exists | `registerPatientAccount`, `connectFacilityRecord`, `src/lib/person/linking.ts` (a code to a contact on the record, or ABHA) |
| Walk-in queue with token numbers | extend | `QueueEntry` (OPD_DOCTOR) and the queue service; Scan and Share tokens (`S-001`); no per-clinic daily token for walk-ins |
| Patient's shared history in a consultation | exists | Shares by category (`src/lib/sharing/`), access requests, the one-visit code, the consult view; every read logged |
| Ask for consent in one tap | extend | `AccessRequest` (the patient approves in the app). No "ask at the desk" path for a patient without the app in hand |
| Vitals, notes, diagnosis | exists (Hospital OS) | Encounter, flowsheet vitals, clinical notes, problem list: built for a hospital's OPD, heavy for a clinic |
| Prescriptions | extend | `MedicationOrder` (structured dose fields exist), the prescription PDF template (`src/lib/documents/templates.ts`), signed PDFs with QR verification. No favourites, no repeat, no brand-to-INN mapping, no letterhead per clinic |
| Medicine names | extend | NLEM 2022 (in code) and WHO INN imports (`MedicineReference`), used today only to protect names in translation |
| Lab orders, catalogue, panels, specimens, results, critical values, verification | exists (Hospital OS) | `LabOrder`, `LabTestCatalog`, `LabPanel`, `LabReferenceRange`, `Specimen` lifecycle, `LabResult` with verification, amendment and critical flags. All inside one facility |
| Lab orders across tenants (clinic → lab) | new | Nothing crosses a facility boundary except through the patient |
| Follow-up reminders | new | Only inpatient medication schedules (MAR) |
| Billing, receipts | extend | `Invoice`, `Payment`, the facility's own gateway account (`FacilityGatewayMode`, 5c). Heavy tariff and charge capture; no simple clinic receipt |
| Pharmacy (stock, dispense, expiry) | extend | Enterprise inventory (`Item`, `StockBalance`, batches, expiry) and `DispensingRecord`. Far heavier than a clinic needs |
| Daily closing and reports | extend | Billing reconciliation and the console's rollups; nothing a clinic owner can read in a minute |
| AI visit brief and chart Q&A | exists | `src/lib/rag/`, per-facility switch (`FacilityAiSwitch`; no row means on) |
| MFA for every record reader; passkeys | exists | Security wave 2: computed from the permission table (`verify-postgres-mfa-all-readers`) |
| Platform console aggregates, "<5", canary crawl | exists | `src/lib/platform/metrics/`, `suppress.ts`, `verify-postgres-platform-console` C8 |

### 2.2 The patient app

| Requirement | Status | What is there today |
|---|---|---|
| Home | extend | `/patient` with a home summary (`src/lib/patient/experience/home.ts`); navigation lists 15 sections, flat |
| Records and timeline | exists | `/patient/records`, `/patient/reports` |
| Upload | exists | Document pipeline (`/patient/documents`), resumable upload |
| Family switcher | exists | Households and proxies (`/patient/household`) |
| Find a doctor | exists | `/patient/doctors` |
| Find a lab, book a test or home collection | new | — |
| Appointments | exists | `/patient/appointments` |
| Prescriptions arriving automatically | extend | `/patient/medications` reads facility medication orders; nothing tells the patient a new one arrived |
| Lab reports arriving automatically | extend | Released lab results show in records once linked; no notice |
| Insurance | exists | `/patient/insurance`, check-in |
| Consent and "who looked at my record" | exists | `/patient/share` (shares, requests, access log, revoke all) |
| AI assistant | exists | Explain my report, timeline, pre-visit questions |
| Settings and language | exists | 11 languages, Urdu right-to-left |
| Pull hospital records through ABDM | extend | M3 (HIU) requests and protocol state built, never run with credentials (`src/lib/hospital/interoperability/abdm/`). It's facility-side; there's no patient-initiated pull |
| Medicine and follow-up reminders | new | — |
| Household proxy within rights | exists | `ProxyGrant` permissions VIEW, UPLOAD, BOOK, SHARE, INSURANCE, USE_AI |
| Fast and offline-tolerant | extend | PWA and perf:mobile budgets exist for the current screens; offline reading of one's own record isn't built |

### 2.3 Messaging

| Requirement | Status | What is there today |
|---|---|---|
| SMS | extend | `src/lib/messaging/sms.ts` (dev outbox, file outbox for gates, no real provider) |
| WhatsApp | new | — |
| App notifications | exists | `PersonNotification`, the `person-notifier` consumer, daily summaries, in English and Hindi |
| Opt-in per channel | new | — |
| Short-lived links | extend | 5-minute signed URLs for files; no link-token for messages |

## 3. Build order

**Clinic, then Patient experience, then Labs**, as the task proposed. The audit confirms it:
- **Clinic first:** it's where the loop starts, and most of its parts exist inside the Hospital OS, so the work is a thin, fast surface plus a few new models (favourites, tokens, receipts, follow-ups, the cross-tenant order).
- **Patient experience second:** prescriptions arriving and the messaging layer are needed before labs can deliver reports, and the ABDM pull and reminders are patient-only.
- **Labs third:** they need the cross-tenant order the Clinic PR defines, and the delivery path the patient PR builds. Until Labs ships, a clinic's lab order prints for any lab.

One deviation inside that order: **messaging lands with the Clinic PR** (prescription delivery by WhatsApp/SMS is part of the clinic's first journey), and the patient PR extends it to reminders and reports.

Each product is one branch and one PR: `clinic/…`, `patient/…`, `lab/…`, each titled "<Product>: …".

## 4. Open questions, with the conservative answer taken

The build proceeds on the conservative answer; each is listed under "Decisions taken for you" in its PR and can be reversed.

| # | Question | Conservative answer taken |
|---|---|---|
| Q1 | May a clinic see the patient's history without a share, because it is now treating them? | **No.** A clinic sees its own records of the patient and nothing else without a share. The care relationship gives a hospital the person's uploads only if the person chose it; a clinic gets the same, nothing more |
| Q2 | How does a patient without the app in hand consent at the desk? | **A one-time code to the patient's own verified phone** (SMS, or WhatsApp if opted in), read out by the patient. Never a staff-ticked box. The share is the default code share narrowed to what the doctor asked for |
| Q3 | Default validity of a consultation share | **24 hours**, as the one-visit code today. Follow-up reading later needs a new share |
| Q4 | Lab order consent: what does the lab see? | **The patient's name, age, sex and phone, the tests and the ordering doctor's name.** No history. The lab gets no share of the record |
| Q5 | Does the ordering doctor see the result without asking? | **Only through a share created with the order,** LABS only, scoped to that order's results, valid 30 days, which the patient sees and can end |
| Q6 | Critical-value alert content | **"A critical result needs your attention", the order reference and a link.** No value, test name or patient name in the message; the doctor opens it in Aarogya |
| Q7 | WhatsApp message content | **No clinical detail:** no medicine, test, diagnosis or value. "You have a new prescription" and a link. The clinic or lab name only if the patient turned on "show the sender's name" (off by default) |
| Q8 | Link tokens | **24 hours, single person, at most 3 opens, prescriptions only.** Lab reports always need sign-in. Never a file attached to WhatsApp or SMS |
| Q9 | Messaging to a patient with no Aarogya account | **Only to a phone verified by a code at the desk, and only after the patient opted in** (recorded with time and who recorded it). Otherwise print |
| Q10 | Medicine catalogue: brands | **A small curated starter list of common brands, each mapped to its INN, marked "pending pharmacist review".** Free text stays allowed, labelled "not in the list". No brand ever replaces the INN on the printed prescription; the INN prints first |
| Q11 | Drug-interaction or dose checks in the clinic | **Allergy conflicts only** (the record's allergies vs the INN), as the Hospital OS does today. No new decision support |
| Q12 | Pharmacy for clinics | **Off by default.** Turned on per clinic by its admin. Dispensing reuses the Hospital OS inventory engine with a simple screen |
| Q13 | Payments | **Cash and UPI marked by hand, or the clinic's own gateway account.** Never through an Aarogya account. No card data touches Aarogya |
| Q14 | AI in clinics | **Off by default per clinic** (a `FacilityAiSwitch` row with `enabled = false` written at set-up). The clinic admin turns it on. The AI never writes |
| Q15 | Clinic size | **Up to 10 doctors** per clinic facility, enforced. Larger practices upgrade to the Hospital OS |
| Q16 | Home collection address | **Shared with the lab only after the patient books, only for that booking,** and never stored on the lab's patient record. It is deleted 30 days after collection |
| Q17 | Lab report signature | **A pathologist's verification** (an MFA-holding PATHOLOGIST) is needed before release. The PDF carries the existing signed-PDF QR check |
| Q18 | Patient-booked lab tests without a doctor | **Allowed** for the lab's own catalogue. The report shows "self-requested" |
| Q19 | ABDM pull | **Mock adapter only** with the real interface; the real gateway waits for certification (`docs/ABDM_CERTIFICATION_PLAN.md`). Pulled records are labelled with their source and "via ABDM" and are read-only |
| Q20 | Reminders | **Only what the patient turned on,** at the times they chose, at most one message per medicine per dose time, quiet hours 22:00–07:00 IST, no streaks or badges |
| Q21 | Hospital upgrade of a clinic | **Same organisation and facility; the kind changes to HOSPITAL and entitlements widen.** No data moves. The change is a console action (two-person) |
| Q22 | Translations | **Machine translations in all 11 languages,** marked pending native review |

## 5. What this plan does not do

- No Hospital OS feature work. Clinic and lab screens reuse its services and never change their behaviour.
- No real WhatsApp, SMS, payment or ABDM provider. Every one is behind an adapter with a mock, as ADR 0003 requires.
- No real patient data: the real-data switch stays off.
