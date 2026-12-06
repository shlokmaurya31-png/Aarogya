# Patient experience: design (finish and unify)

- **Status:** Design, 2026-12-06 (clinic-first Phase 0, `docs/CLINIC_FIRST_PLAN.md`). Built on branch `patient/…` after the Clinic PR.
- **Builds on:** the patient app as it is (`/patient`: records, documents, households, doctors, appointments, insurance, share, AI), consent sharing, households, the document pipeline, the ABDM M3 code, messaging (`docs/MESSAGING_DESIGN.md`).

## 1. Goals

- **One clear home** instead of fifteen flat sections.
- **Things arrive by themselves:** prescriptions from clinics and reports from labs.
- **New:** booking a lab test or home collection, pulling hospital records through ABDM, and medicine and follow-up reminders.
- **Everything works for a household proxy,** within the grant's rights.
- **Fast and offline-tolerant** on cheap phones.

**No engagement tricks:** no streaks, badges, red dots that never clear, or messages the patient didn't ask for. Every notice is something that happened to their record or something they asked to be reminded of.

## 2. The home

One screen, top to bottom:

1. **Who:** the family switcher (the member's name; changes the subject, never the actor).
2. **New for you:** new prescriptions, new reports, access requests waiting, bookings today. Each card clears when opened.
3. **Today:** medicine reminders due (if turned on), an appointment or a lab collection.
4. **Four big buttons:** Records, Upload, Find a doctor or lab, Share my record.
5. **The rest,** as a short list: appointments, prescriptions, lab tests and reports, insurance, who looked at my record, AI assistant, settings and language.

The bottom bar on phones: Home, Records, Find, Me.

## 3. Screens

| Screen | Status | What |
|---|---|---|
| Records and timeline | extend | One timeline across facilities, labs, ABDM pulls and uploads, each labelled (verified, patient-provided, via ABDM) |
| Prescriptions | new view | Every prescription with its clinic and doctor, the lines written out in the patient's language (medicine names never translated), "Set reminders", the PDF |
| Lab tests and reports | new | Bookings (status) and reports (values with ranges and flags, the PDF, "Explain my report") |
| Find a doctor or lab | extend | The directory, plus labs: search by test, area, home collection, price |
| Book a lab test | new | Tests or panel, walk-in or home collection, slot, address (home only), confirm; pay at the lab (cash, UPI) or through the lab's own gateway |
| Hospital records (ABDM) | new | "Get records from a hospital": consent request through ABDM (mock adapter), status, and the records when they arrive |
| Reminders | new | Medicine reminders from a prescription (times chosen by the patient), follow-up reminders, quiet hours, channel (app, WhatsApp, SMS) |
| Who looked at my record | exists | The access log and "revoke all" |
| Settings | extend | Language, messaging channels and opt-ins (`docs/MESSAGING_DESIGN.md` §3), "show the sender's name" (off) |

## 4. Arriving by themselves

- **A prescription** signed at a clinic whose record of the patient is linked to their Person appears in Prescriptions at once (the clinic's `MedicationOrder` and PDF, read through the link as today), with a "New for you" card and a notice by the patient's channels.
- **A lab report** released by a lab appears in Lab reports, labelled with the lab, with the PDF.
- **A household proxy** gets the member's cards only if their grant allows: VIEW with PRESCRIPTIONS for prescriptions, VIEW with LABS for reports.
- **The notifier** is the existing `person-notifier` consumer with new kinds (`PRESCRIPTION_RECEIVED`, `LAB_REPORT_READY`, `REMINDER_DUE`, `ABDM_RECORDS_ARRIVED`), and the messaging layer picks the channel.

## 5. Booking a lab test

1. Search by test name (or a panel), or start from a doctor's requisition in the app ("Book this at a lab").
2. Pick a lab (distance, price, home collection, report time).
3. Pick walk-in or home collection. For home, pick a slot and give the address (stored on the booking only; `docs/LAB_DESIGN.md` §4).
4. Confirm. A proxy needs BOOK.
5. The lab's accept, collection and report each show on the booking, with a notice.

## 6. Pulling hospital records through ABDM

- **Interface:** `AbdmHiuAdapter` with `requestConsent(personId, hipId, hiTypes, dateRange)`, `consentStatus(requestId)`, `fetchRecords(artefactId)`. The mock adapter is the default and the only one allowed (`ABDM_HIU_MODE` other than `mock` is refused until certification). It returns synthetic FHIR bundles for a synthetic HIP.
- **The flow:**
  1. The patient enters their ABHA address (verify-only, M1; no Aadhaar, ever).
  2. They pick a hospital (by HFR id from the mock's list) and what to fetch (prescriptions, reports, discharge summaries, OPD notes) and the period.
  3. They approve (the mock stands in for the ABDM consent manager).
  4. Records arrive.
- **Storage:** person-owned `ExternalRecord` rows (`personId`, source HIP id and name, hiType, the FHIR bundle's mapped entries, received at), labelled **"via ABDM, from <hospital>"**, read-only, never merged into a facility's record.
- **Sharing:** they're included in a share only with a new category flag `ABDM` ticked, off by default.
- **Consent:** the ABDM artefact's purpose (self-requested), expiry and hiTypes are kept with the pull; revoking it stops further fetches; what was fetched stays the patient's until they delete it.

## 7. Reminders

- **Medicine reminders:**
  - made by the patient from a prescription line: times (pre-filled from the frequency: OD 09:00, BD 09:00 and 21:00, TDS 09:00, 14:00 and 21:00; editable), until the duration ends;
  - "Taken" or "Skip" in the app;
  - nothing is sent if the patient didn't turn it on.
- **Follow-up reminders:** the day before a clinic's follow-up date, if the patient opted in to reminders.
- **Limits:**
  - at most one message per medicine per dose time;
  - none between 22:00 and 07:00 IST (moved to 07:00);
  - turning reminders off stops them at once.
- **No streaks, scores or nagging.** A missed dose is never chased.
- **A proxy** may set reminders for a member with VIEW and PRESCRIPTIONS; they go to the proxy's own channels.

## 8. Offline and cheap phones

- **Budgets:** every new screen inside perf:mobile (the mid-range Android profile and slow 4G); the home under 60 KB of HTML for a heavy patient (as the existing PAGE_BYTES_BUDGET).
- **Offline:** the service worker keeps the last opened prescriptions and reports for the signed-in person (encrypted at rest with the session's key, cleared at sign-out, as the cache-privacy rule requires) and shows them read-only with "as of" when offline. Nothing is written offline except "Taken" marks, which sync later.

## 9. Events

PERSON scope, ids and closed codes only, v1:

| Event | Payload |
|---|---|
| `LabBookingChanged` | (see `docs/LAB_DESIGN.md`) |
| `AbdmPullRequested` / `AbdmPullChanged` | `pullId, personId, hipId, hiTypes[], from, to` |
| `ExternalRecordsReceived` | `pullId, personId, count, hiTypes[]` |
| `ReminderPlanChanged` | `planId, personId, kind (MEDICINE, FOLLOW_UP), action` |
| `ReminderDue` | `planId, personId, channel` |
| `MessagingPreferenceChanged` | `personId, channel, from, to` |

## 10. Gates and journeys

| Gate | Proves |
|---|---|
| `verify-postgres-patient-arrivals` | A signed prescription and a released report appear for the patient and for a proxy with the right grant only; a proxy without LABS sees no report; notices carry no detail |
| `verify-postgres-abdm-pull` | The mock flow end to end; records labelled and read-only; never shared without the ABDM flag; an Aadhaar-like value anywhere is refused whole; the real mode is refused |
| `verify-postgres-reminders` | Nothing without opt-in; quiet hours; one per dose time; off stops at once; a proxy's reminders go to the proxy |
| `verify-postgres-patient-route-sweep` (extended) | Every new patient route with another person's objects: 404 |
| Extended | perf:mobile for the new screens; axe on each; the cache-privacy check for the offline copies |

**Browser journeys** (`e2e/patient-home.spec.ts`, `e2e/abdm-pull.spec.ts`):
- The patient, in Hindi, adds a parent, books a lab test for them as a proxy, and receives the report (finished in the Lab PR).
- The patient pulls a (mock) ABDM hospital record into their history.

## 11. Decisions taken for you

1. The home shows only what happened or what the patient asked for. No engagement tricks.
2. ABDM pulls are person-owned, labelled, read-only, and shared only when the patient ticks ABDM.
3. ABDM is mock-only until certification; verify-only ABHA, no Aadhaar.
4. Reminders are opt-in, capped, with quiet hours; missed doses are never chased.
5. Offline copies are encrypted, read-only, and cleared at sign-out.
