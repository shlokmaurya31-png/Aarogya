# Messaging: WhatsApp, SMS and the app

- **Status:** Design, 2026-12-06 (clinic-first Phase 0, `docs/CLINIC_FIRST_PLAN.md`). Built with the Clinic PR (prescription notices) and extended in the Patient experience and Lab PRs.
- **Builds on:** `src/lib/messaging/sms.ts` (the SMS boundary), `PersonNotification` and the `person-notifier` consumer (`docs/CONSENT_SHARING_DESIGN.md` §15.3), the outbound-address helper (`src/lib/net/outbound.ts`), ADR 0003 (adapters with mocks).

## 1. Rules

1. **The patient chooses the channels.** Nothing goes by WhatsApp or SMS without an opt-in recorded for that channel.
2. **No clinical detail** in a WhatsApp or SMS message: no medicine, test, diagnosis, value, doctor's specialty or facility type. By default no sender name either; the patient can turn on "show the sender's name".
3. **No reports or files attached,** ever. A message carries a link.
4. **Links need sign-in or a short-lived token.** Tokens open prescriptions only; lab reports always need sign-in.
5. **Templates only:** every outgoing text comes from a closed, versioned catalogue, in the patient's language. No free text from staff.
6. **Outbound calls only through the outbound-address helper,** to an allow-listed provider host.
7. **No message content in logs.** Delivery logs keep the template id, channel, status and a masked number.

## 2. Channels and adapters

```ts
interface MessagingAdapter {
  channel: "WHATSAPP" | "SMS";
  send(to: E164, template: TemplateId, vars: TemplateVars, lang: LanguageCode): Promise<SendResult>;
}
```

- **SMS:** the existing `sendSms` sits behind this interface. The mock is the file outbox (`.data/outbox/sms.jsonl`) in gates and the dev console otherwise; no real provider yet. A DLT-registered Indian sender (e.g. MSG91) is a pre-launch item.
- **WhatsApp:** a Business API provider adapter (`WHATSAPP_PROVIDER`). Only `mock` exists: it appends to `.data/outbox/whatsapp.jsonl` and records the template and variables. Any other value is refused until a provider is chosen, its templates are approved by Meta, and its host is on the outbound allow-list. Pre-launch item.
- **The app:** `PersonNotification` as today. Always written; the app's "New for you" reads it.

**Choosing the channel:** the app always; then WhatsApp if opted in; else SMS if opted in; else nothing more. A WhatsApp failure falls back to SMS once, if SMS is opted in.

## 3. Opt-in

```prisma
model MessagingPreference {          // person-scoped
  personId, channel WHATSAPP | SMS, status OPTED_IN | OPTED_OUT,
  phoneContactId (a verified PersonContact), source APP | CLINIC_DESK | LAB_DESK,
  recordedByUserId?, recordedAt, showSenderName Boolean @default(false),
  @@unique([personId, channel])
}
model FacilityMessagingConsent {     // facility-owned, for patients with no Aarogya account
  facilityId, patientId, channel, phoneVerifiedAt, status, recordedByStaffId, recordedAt
}
```

- **In the app:** Settings → Messages: WhatsApp on/off, SMS on/off, "show the sender's name", reminders on/off.
- **At a clinic or lab desk** (a patient with no account, or who'd rather): the phone is verified by a code sent to it first, then the staff member records the patient's spoken "yes" for the channels named. It's recorded with who and when, and confirmed to the patient by one message ("You'll get Aarogya messages on this number. Reply STOP to end"). STOP (WhatsApp) or the link in SMS ends it.
- **Opt-out is immediate** and wins over everything, including reminders the patient set.

## 4. Templates

A closed catalogue (`src/lib/messaging/templates.ts`), each with a version, the 11 languages (machine translations pending native review), and the variables it may carry. A unit test refuses a template whose text or variables could carry clinical detail (a denylist of variable names and a check that every variable is a link, a time, a reference or an opted-in sender name).

| Template | Text (English) | Variables |
|---|---|---|
| `RX_READY` | "You have a new prescription{ from <sender>}. Open: <link>" | sender?, link |
| `LAB_REPORT_READY` | "Your lab report is ready{ from <sender>}. Sign in to see it: <link>" | sender?, link (sign-in) |
| `LAB_BOOKING_UPDATE` | "Your lab booking is <status>. <link>" | status (closed list), link |
| `HOME_COLLECTION_TOMORROW` | "Sample collection tomorrow between <window>. <link>" | window, link |
| `FOLLOW_UP_TOMORROW` | "Reminder: follow-up visit tomorrow{ at <sender>}. <link>" | sender?, link |
| `MEDICINE_REMINDER` | "Medicine reminder for <time>. <link>" | time, link |
| `ACCESS_REQUEST_WAITING` | "Someone asked to see your record. Open Aarogya to decide: <link>" | link |
| `CONSENT_CODE` | "Your Aarogya code is <code>. Share it only with the doctor in front of you." | code |
| `STAFF_CRITICAL_ALERT` (to a doctor, on their own opt-in on their verified work phone) | "A critical result needs your attention. Open Aarogya." | none (no reference or link: the doctor opens Aarogya) |
| `LAB_CONTACT_DOCTOR` (to the patient, when no doctor at the clinic acknowledged a critical result in 15 minutes) | "Please contact your doctor today about a recent test result. Open Aarogya: <link>" | link (sign-in) |
| `LAB_REPORT_AMENDED` (to the patient, when the lab amends a released report) | "Your lab report was updated by the lab. See it in Aarogya: <link>" | link (sign-in) |
| `OPT_IN_CONFIRMED` | "You'll get Aarogya messages on this number. Reply STOP to end." | — |

## 5. Links

- **Sign-in links** go to the page after sign-in.
- **Token links** (`MessageLinkToken`): 32 random bytes, only the sha-256 stored; bound to one person and one prescription document; valid 24 hours; at most 3 opens; rate-limited per address in the database.
  - Opening one shows that prescription only, with a "Sign in to see everything" button. It can't be widened to anything else.
  - Every open is written to the person's access log (`via: MESSAGE_LINK`).
  - A revoked or expired token is a plain "This link has expired" page, with no hint of what it was for.

## 6. Events

| Event | Scope | Payload |
|---|---|---|
| `MessagingPreferenceChanged` | PERSON | `personId, channel, from, to, source` |
| `FacilityMessagingConsentChanged` | FACILITY | `facilityId, patientId, channel, from, to` |
| `MessageQueued` | PERSON or FACILITY | `messageId, template, channel` |
| `MessageStatusChanged` | same | `messageId, from, to (SENT, DELIVERED, FAILED, FELL_BACK)` |
| `MessageLinkOpened` | PERSON | `tokenId, personId, outcome` |

The send itself happens in the `message-sender` consumer after the commit (at-least-once, idempotent by message id), never inside the business transaction.

## 7. Gates

| Gate | Proves |
|---|---|
| `verify-postgres-messaging` | No opt-in, no message (WhatsApp or SMS); opt-out at once; desk opt-in needs a verified phone; channel choice and the single fallback; idempotent sending; the outbox text has no clinical canary (a medicine, test, value and diagnosis canary in the source record, zero tolerance); no file attached; every template in 11 languages |
| `verify-postgres-message-links` | A token opens exactly one prescription, 3 times, for 24 hours; a lab report never opens by token; logged; expired and foreign tokens say nothing |
| Extended | `verify-postgres-phi-logs` (no message text in logs), `verify-postgres-outbound-addresses` (the provider host), the console's aggregates (messages by channel and status, "<5") |

## 8. Decisions taken for you

1. Opt-in per channel; opt-out wins at once.
2. No clinical detail, no sender name by default, no attachments.
3. Tokens: 24 hours, 3 opens, prescriptions only; reports need sign-in.
4. Templates only, closed and versioned; no staff free text.
5. WhatsApp mock only until a provider and its templates are approved; SMS keeps its existing mock.
6. Sending happens in a consumer after the commit, never in the business transaction.
