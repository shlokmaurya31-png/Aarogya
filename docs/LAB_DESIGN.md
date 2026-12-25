# Aarogya Lab: design

- **Status:** Design, 2026-12-06 (clinic-first Phase 0, `docs/CLINIC_FIRST_PLAN.md`). Built on branch `lab/…` after the Clinic and Patient experience PRs.
- **For:** standalone diagnostic labs and their collection centres.
- **Why labs join:** orders arrive from Aarogya doctors and patients, and the lab dashboard shows exactly how much business came through Aarogya.
- **Builds on:**
  - the provider model (`docs/PROVIDER_MODEL_DESIGN.md` §6–7: `LabRequisition`, `LabAccession`, the LAB_ORDER share);
  - the Hospital OS laboratory (`LabTestCatalog`, `LabPanel`, `LabReferenceRange`, `LabOrder`, `Specimen`, `LabResult` with verification, amendment and critical flags; `src/lib/hospital/labOrder.ts`, `specimenLifecycle.ts`, `labResultLifecycle.ts`), used and never changed;
  - signed PDFs (`src/lib/documents/templates.ts`, the lab report template);
  - messaging (`docs/MESSAGING_DESIGN.md`).

## 1. Organisation

- **A lab organisation** has one or more LAB facilities (processing branches) and any number of COLLECTION_CENTRE facilities, each routed to one LAB (`LabRoute`).
- **Staff:** facility admin (lab admin), FRONT_DESK, PHLEBOTOMIST, LAB_TECHNICIAN, PATHOLOGIST (`docs/PROVIDER_MODEL_DESIGN.md` §8). Everyone who reads results holds MFA.
- **Set-up** (`/lab/setup`): lab name and address, NABL accreditation number (optional, shown on the report), working hours, home-collection areas (pincodes) and slots, the catalogue (start from a template list of common tests and panels and set prices), the pathologist's details for the report.

## 2. The catalogue

- **Tests and panels** are `LabTestCatalog` / `LabPanel` rows owned by the lab's facility (`facilityId` set), with the lab's own price.
- **Prices** live in a new field `priceMinor` (paise); the existing `demoPriceInr` stays for the Hospital OS's demo data and is never shown by a lab.
- **Reference ranges and critical limits** are `LabReferenceRange` rows per test. A lab's own ranges are marked `isDemoData = false` only when the lab's pathologist confirms them (audited); until then the report says "reference range as configured by the lab".
- **The public catalogue** (what patients and doctors see) is name, sample type, price, report time and home-collection availability. Nothing else.

## 3. Orders in

| Source | How it arrives |
|---|---|
| An Aarogya doctor | A `LabRequisition` with `labFacilityId` = this lab. The lab's inbox lists it with the tests, the ordering doctor and clinic, and the patient's demographics (name, age, sex, phone). **Accept** creates the lab's `Patient` record (linked to the Person by the consent that sent it), a `LabAccession`, and one `LabOrder` per test, in one transaction with their events; **decline** with a reason code |
| A patient booking | `LabBooking` (person-scoped, made by the patient or a proxy with BOOK): tests from the public catalogue, walk-in or home collection, a slot. The lab accepts as above. The report says "self-requested" |
| Walk-in | The front desk registers the patient (verified linking optional) and enters the tests |

Each `LabOrder` reuses the Hospital OS lab model, under an `Encounter` of type OPD at the lab facility (the lab's visit). No Hospital OS code changes.

## 4. Home collection

- **Slots** per collection area (pincode list) and time window, with a capacity (`HomeCollectionSlot`).
- **The address:** given by the patient at booking, stored only on the booking (encrypted, bound to its row), shown only to the assigned phlebotomist on the day, and deleted 30 days after collection. It is never copied to the lab's patient record.
- **The phlebotomist's list:** today's visits (time, area, tests, tubes needed); "Collected" scans or types the accession barcode onto each specimen; "Not collected" with a reason.

## 5. Sample tracking

The existing specimen lifecycle: ORDERED → COLLECTION_PENDING → COLLECTED → RECEIVED → ACCEPTED → IN_PROCESS → RESULTED, with REJECTED and recollection. A collection centre's specimens move to its routed LAB with a dispatch batch (`SampleDispatch`: centre, lab, specimens, sent at, received at).

## 6. Results, verification and the report

1. **Entry:** the technician enters values per test. Abnormal and critical flags are computed from the lab's reference ranges (never invented when there's no range).
2. **Verification:** a PATHOLOGIST verifies, which releases the results. Nothing is released unverified. An amendment after release is a new version, as today.
3. **The report PDF:** the lab's letterhead, NABL number, pathologist, each value with unit, range and flag, and the signed-PDF QR check.

**On release, in one transaction:**
- the results, the report document and the events;
- the requisition's status (REPORTED) on the ordering side;
- the patient notification (app, plus a WhatsApp/SMS notice if opted in, with no detail);
- the LAB_ORDER share covering the lab's record, if the patient consented.

## 7. Delivery

- **To the patient:** in their history as verified results, labelled with the lab's name, with the PDF. Through the existing link of the lab's record to the Person. A household proxy with VIEW and LABS sees it within their grant.
- **To the ordering doctor:** through the LAB_ORDER share only (LABS, that requisition's results, 30 days). Every read is logged in the person's access log.
- **Never a report attached to WhatsApp or SMS.** The notice says a report is ready and links to sign-in.

## 8. Critical values

- **A critical result** (beyond the critical limits, or flagged by the technician) raises `LabCriticalValueRaised` on release.
- **The ordering doctor** gets an in-app alert at their clinic and, if they opted in, a WhatsApp/SMS notice saying only "A critical result needs your attention", with the order reference.
- **The lab** must record that it telephoned the doctor (or that it couldn't, and tried again) within 30 minutes. The lab dashboard shows unacknowledged criticals at the top.
- **Self-requested tests:** the alert goes to the patient (in the app, plain words, "please see a doctor today"), and the lab records its call to the patient.

## 9. Billing

Receipts as in the clinic (`docs/CLINIC_DESIGN.md` §7): cash, UPI marked by hand, or the lab's own gateway account. Never through Aarogya. Prices come from the lab's catalogue at the time of the order.

## 10. The lab dashboard

The reason labs join. For the lab's own facilities only:
- orders received through Aarogya, by source (doctor, patient booking) and by referring clinic, by day, week and month;
- revenue from them (the lab's own receipts);
- turnaround (accepted → released) and critical calls on time.

**Counts of referring clinics are the lab's own business data,** shown in full; nothing about other labs.

## 11. Events

FACILITY scope unless noted; ids and closed codes only; v1.

| Event | Payload |
|---|---|
| `LabSetUp` | `facilityId, kind` |
| `LabCatalogueChanged` | `facilityId, catalogTestId?, panelId?, action` |
| `LabRequisitionChanged` (ordering facility's scope) | `requisitionId, orderingFacilityId, labFacilityId?, from, to, tests` |
| `LabAccessionCreated` | `facilityId, accessionId, source (REQUISITION, BOOKING, WALK_IN), tests` |
| `LabBookingChanged` (PERSON) | `bookingId, personId, labFacilityId, from, to, homeCollection` |
| `HomeCollectionChanged` | `facilityId, bookingId, from, to` |
| `SampleDispatchChanged` | `facilityId, dispatchId, from, to, specimens` |
| `LabReportReleased` | `facilityId, accessionId, documentId, results, critical` |
| `LabCriticalValueRaised` | `facilityId, accessionId, requisitionId?` |
| `LabCriticalCallRecorded` | `facilityId, accessionId, outcome` |

Plus the existing lab, specimen and result events, emitted by the services the lab reuses.

## 12. Gates and journeys

| Gate | Proves |
|---|---|
| `verify-postgres-lab-orders` | A requisition reaches only the named lab; accept creates the record, accession and orders with events; decline; a booking by a proxy with BOOK only |
| `verify-postgres-lab-tenancy` | Lab B never sees lab A's inbox, records or results; a collection centre reaches only its routed lab; the lab never sees the patient's history (canaries in the history, zero tolerance) |
| `verify-postgres-lab-results` | Entry, flags from ranges only, pathologist verification needed, release in one transaction with delivery to the patient and the share, amendment as a version |
| `verify-postgres-lab-delivery` | The patient and their proxy see the report; the ordering doctor only through the share, LABS only, logged; no share means nothing; a notice with no detail |
| `verify-postgres-lab-critical` | The alert reaches the ordering doctor with no value in it; the call record; self-requested criticals reach the patient |
| `verify-postgres-home-collection` | The address only to the assigned phlebotomist on the day, encrypted, deleted at 30 days |
| Extended | tenancy sweep, "AI never writes", console canary crawl (lab aggregates) |

**Browser journeys** (`e2e/lab.spec.ts`):
1. The doctor orders a test.
2. A lab does home collection, enters the result and verifies it.
3. The result lands with the patient and the doctor, with a critical-value alert.
4. In Hindi, a patient adds a parent, books a lab test for them as a proxy, and receives the report.

## 13. Decisions taken for you

1. Labs reuse the Hospital OS lab models in their own facility; nothing new is written into the Hospital OS.
2. A lab sees demographics and tests only, never history.
3. Nothing is released without a pathologist's verification.
4. The home address lives on the booking only, encrypted, and is deleted after 30 days.
5. Critical alerts carry no value; the lab records its call.
6. Self-requested tests are allowed and labelled.
7. Prices are the lab's own (`priceMinor`); `demoPriceInr` is never shown by a lab.
