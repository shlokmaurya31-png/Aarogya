# The Aarogya platform console: design

- **Status:** design for review, then built on branch `platform/console` (2026-12-02).
- **For:** the Aparix Ventures / Aarogya team only. One place to see the whole platform and run it.
- **Rule that outranks everything here:** the console never shows a patient's clinical content. No record, upload, result, note, AI question or answer, and no consent's contents. Patients appear only as aggregate counts and as account status, looked up by exact id or masked phone, for support.

## 1. Where it runs

- **Same app, no new service.** A `/console` route group and `/api/console/*` routes in this Next.js app. The spec asked for `/platform`, but the public site already serves `/platform/doctors`, `/platform/hospitals` and others.
- **Its own host.** They're served only when the request's host is `ADMIN_HOST` (for example `console.aarogya.internal`). Every other host gets a 404 for them, and `ADMIN_HOST` serves nothing else except the sign-in API and static files. With `ADMIN_HOST` unset, the console is off everywhere.
- **Not indexed.** `X-Robots-Tag: noindex, nofollow` on every console response, and a `robots` meta tag.
- **Its own strict CSP.** `default-src 'self'`; `script-src 'self' 'nonce-…' 'strict-dynamic'`; `connect-src 'self'`; no third-party origins (no Razorpay, fonts, video or images); `frame-ancestors 'none'`; `form-action 'self'`.

## 2. Who can sign in

- **Separate accounts.** Platform staff accounts are separate from hospital staff and patient accounts. A console account is a `User` with role `AAROGYA_ADMIN` and a `PlatformMember` row naming its console role. A hospital or patient account can never hold a `PlatformMember` row; a check constraint by trigger refuses it.
- **Roles:**

| Role | Sees | Changes | Approves dangerous actions | Manages owners and admins |
|---|---|---|---|---|
| PLATFORM_OWNER | everything the console shows | everything | yes | yes (two-person) |
| PLATFORM_ADMIN | everything | everything except owners | yes | admins only (two-person) |
| PLATFORM_SUPPORT | everything but Revenue | support actions (patient account lock, unlock, resend verification, closure cancel or confirm; doctor verification decisions) | no | no |
| PLATFORM_VIEWER | everything but Revenue | nothing | no | no |

- **Revenue (security wave 2).** A console capability, `REVENUE`, held by owners and admins only (`src/lib/platform/capabilities.ts`): Aarogya's subscription invoices and payments by month and organisation, and each hospital's bills raised and payments collected (rollup counts and sums, "<5" suppressed). Never a patient's bill or line item, and never a hospital billing permission: platform staff hold none (no reconciliation, tariffs or bill reads). Support and viewers get not-found on the screen and 403 on its export; hospital billing totals no longer appear on Operations, its export, the home tiles or the operations report. Gate d10 R1–R4.

- **Mandatory MFA.** An authenticator app (TOTP, from RAG Phase 7b); no SMS. A console account without one can only enrol: every console route and API answers "enrol your authenticator first".
- **Sessions.** At most 12 hours, ended after 30 minutes idle (the Phase 7b session rows), and revocable from the Security screen.
- **Re-authentication.** Any dangerous action needs a fresh authenticator code in the request itself, not just a recent sign-in.
- **Sign-in limits.** The rate limits that exist, plus a lockout: 5 failed console sign-ins in 30 minutes lock the account for 30 minutes, audited (the sign-in route's own per-email limit, 5 in 15 minutes, would stop a tenth try).
- **The first owner.** Created only by a one-time CLI command, `npm run platform:bootstrap-owner -- --email … --name …`. It refuses if any owner exists. There's no web route for it.

## 3. Every action is recorded

- **A catalogued event.** Every console action emits a domain event (`PlatformActionRecorded`, PLATFORM scope; payload is the action kind, target type and id, and outcome; never free text) in the same transaction as its change. That follows the CI emit rule.
- **The platform audit log.** The same action is also written to `PlatformAuditLog`: actor, role, action, target, reason, outcome and time. It is **append-only for everyone, owners included**. A database trigger refuses `UPDATE` and `DELETE` on the table; the console reads it and has no edit path.

## 4. Two people for dangerous actions

**Dangerous actions:**
- turning on the real-data switch, a per-provider PHI flag, the external-knowledge setting, or a per-language AI switch;
- recording or revoking clinical sign-off;
- suspending or offboarding a hospital;
- granting or removing an owner or admin;
- the global AI kill switch going from off back to on (resuming AI);
- changing a facility's time zone.

**How one runs:**

1. **Request.** An owner or admin requests the action, with a reason and a fresh authenticator code. It becomes a `PlatformPendingAction`, and nothing changes yet.
2. **Approve.** A *different* owner or admin approves it, also with a fresh code. It then runs at once, in one transaction with its event and audit rows.
3. **One owner, no admin.** If only one owner exists and there are no admins, nobody else can approve. The action waits **24 hours**; everyone with console access is emailed when it's requested; any console member except a viewer can cancel it in that time; and it runs at the next tick after 24 hours, unless cancelled.
4. **Cancel.** The requester or any approver-role member can cancel while it's pending.

The engine is `src/lib/platform/actions.ts`. Each kind is a registered executor; there's no generic "run arbitrary change" path.

**Env-backed switches.** The real-data switch and the per-provider PHI flags are environment variables today. The console adds a second key: the effective switch is on only when **both** the environment variable is `true` **and** the console's approved switch is on. Both default off, and the check fails closed until the console switch has been read. The console never sets an environment variable.

## 5. Screens

1. **Overview.** Counts of organisations, facilities, doctors, staff and persons (persons as counts only); sign-ups and active accounts by week; AI cost today and this month; health at a glance; open alerts and pending dangerous actions.
2. **Hospitals and facilities.**
   - Onboarding: create an organisation and its facilities, and invite the first hospital admin.
   - Status and settings: time-zone requests (decided here, two-person), the AI token budget, offline-mode ward status.
   - The per-facility AI switch (RAG Phase 8b, decision 2d): off at once; on only while the platform-wide switch is on; one-person, audited, with an event.
   - Suspension and offboarding (two-person).
3. **Doctors.** The verification queue from the doctor network: approve, or reject with a reason code. Directory status counts.
4. **Staff and platform users.**
   - Hospital admin accounts: list, lock or unlock, reset MFA. The console never sees what they see.
   - Platform members: roles, invites, removal. Owner and admin changes are two-person.
5. **Patient accounts (support).**
   - Lookup is by exact person id or by full phone number, matched by hash. Results show the masked phone (`••••••1234`) only, and every lookup needs a typed reason and is audited.
   - The screen shows account status (active, locked, closing, closed), verification state, household membership counts and closure dates.
   - Actions: lock or unlock, resend verification, cancel or confirm a closure within the 30-day grace period.
   - No name next to anything about health. No records, no consents' contents.
6. **Switches and settings.**
   - The real-data switch and per-provider PHI flags (console key plus environment, both shown).
   - External knowledge per organisation.
   - Per-language AI switches, only with a linked evaluation.
   - Clinical sign-off.
   - The global AI kill switch and maintenance mode.
   - Read-only environment settings. A secret is shown only as "set" or "not set".
7. **AI.**
   - Usage and cost by organisation, facility, mode and model; facility and per-person budgets; provider health.
   - The evaluation history: every sealed split and development run from `eval/rag/sealed/runs.json`, with Recall@8, MRR, correct-with-citations, abstentions and confidently wrong.
   - Knowledge ingestion failures across organisations (metadata only).
8. **System health.**
   - The event outbox backlog and age per lane, consumer lag, and failed and dead-lettered events (metadata, with retry).
   - The worker and cron last run.
   - Database size and slow queries.
   - Error rates and latency against the perf budgets.
   - The latest CI and deploy status (from the files CI writes; no outbound calls).
9. **Security.**
   - Platform audit log search; failed sign-ins and lockouts; rate-limit hits.
   - Every failed password sign-in on every surface (RAG Phase 8b, decision 2b), with alerts at 5 per account and 20 per address in 15 minutes.
   - Active platform sessions (revoke).
   - Dependency-audit and secret-scan status from CI.
   - The ASVS checklist status (`docs/SECURITY_CHECKLIST.md`).
10. **Compliance.**
    - The pre-launch checklist, with owners and status.
    - Data-subject requests (access, correction, deletion) as a queue with deadlines.
    - Account closures pending.
    - Consent statistics as aggregates only.
11. **Integrations.** ABDM (mock), NHCX (mock), and Razorpay per hospital (connected or not: payments always go to the hospital's own account, and the console never moves money). Storage, email and SMS providers, shown as "set" or "not set".
12. **Incidents.** Declare an incident; the kill switches and maintenance mode; a timeline of entries that later becomes the post-mortem.

Desktop first, working on a phone. Every screen passes axe and stays within the perf budgets.

## 6. Threat model

| # | Threat | Control | Gate |
|---|---|---|---|
| PC1 | Clinical content leaks into the console | Console queries read only counts and account fields, never a clinical table's text; no path through the person access resolver | Canary crawl: synthetic clinical canaries, every console page and API response, fails on any canary, name-with-health-data or unmasked identifier |
| PC2 | The console is reachable on a public host | Host check in the proxy and again in every console route; noindex | Requested on the public host: 404 everywhere |
| PC3 | A stolen password opens the console | Mandatory TOTP; lockout; 12-hour and 30-minute session limits; revocable sessions | MFA-required gate; lockout gate |
| PC4 | One insider flips a dangerous switch | Two-person rule; the 24-hour wait with notice to everyone when only one owner exists; a fresh code for each request and approval | A gate per dangerous kind |
| PC5 | History rewritten to hide an action | Append-only audit log (database trigger), plus the same act as an event | Update and delete refused, even as the table owner's application role |
| PC6 | A viewer changes something | Every mutating route checks the role on the server | Viewer journey: every mutating route answers 403 |
| PC7 | The kill switch is slow to bite | Read on every AI request (one indexed row); no cache | Kill-switch gate: the next request after it's switched is refused, on every AI path |
| PC8 | Secrets shown on the settings screen | Only "set" or "not set" is ever read | Canary crawl includes a fake secret value |
| PC9 | Support lookups used to browse patients | Exact id or full phone only (no search by name); a typed reason per lookup; audited; rate-limited | Lookup by partial phone or name is refused; each lookup is audited |

## 7. Open questions

1. `ADMIN_HOST` in production: an internal hostname behind the company VPN or SSO, or a public name with an IP allow-list? The console works either way; the decision is the network's.
2. Should a PLATFORM_SUPPORT member's doctor-verification decisions also need a second reviewer for rejections?
3. Data-subject requests: today the product has closures, but no access or correction request flow. The Compliance queue shows closures and an empty request queue with its deadlines rule, until that flow exists.
4. A passkey (WebAuthn) as an alternative to TOTP: the spec allows it, but it isn't built here (TOTP only).
5. CI and deploy status: the console reads what CI writes to the repository's artifacts, not GitHub's API (no outbound calls). Live status needs a decision on a read-only token.

---

# Console 2: detailed metrics (platform/console-2)

- **Status:** design, then built on branch `platform/console-2` (2026-12-03). Everything above still holds; this adds to it.
- **Goal:** run the company from the console. Every number opens a detail view, with trends, comparison with the previous period, filters and CSV export.
- **Where:** `/console` on `ADMIN_HOST`, as above (the spec says `/platform`, which is the public site's).

## 8. Rules that don't change

- **No clinical content, ever.** No record, upload, result, note, AI question or answer, consent contents, or a name next to anything about health. Patients appear as aggregate counts and as account status only (the support lookup stays as it is, §5.5).
- **The console reads aggregates.** Every metric on these screens comes from the rollup tables (§10). The only reads of clinical or person tables are the rollup job's (server-side, counts only) and the existing support lookup. The console's own operational tables (pipeline, tickets, checklist, announcements, flags, costs, notes) hold no patient data and are read directly.
- **The one exception: break-glass (security wave 1).** Platform staff hold no clinical or patient-level read permission. To read one patient's chart (a safety or legal emergency), an owner requests break-glass with a reason: two people approve it (or, with a single owner, an authenticator code, a one-hour wait and an email to the owner). The grant covers one patient for at most an hour; every read is in the append-only record-access log and the audit trail (`src/lib/platform/breakGlass.ts`; `verify-postgres-platform-break-glass`).
- **Small-number suppression (§11)** on every breakdown, every screen and every export.
- **Unchanged:** roles, the mandatory authenticator, step-up for dangerous actions, the two-person / 24-hour rule, the append-only audit with an event for every action, the console's own CSP, `ADMIN_HOST` only, and the canary crawl. Every new route and response joins the crawl.

## 9. Metrics: definitions

Every metric is a count or a sum per **bucket** (an hour or an India day) and per **dimension value**. A screen's period total is the sum of its days (or, for "active" metrics, computed over the whole period from the rollup's per-period rows; see the formula). Times are India time (`Asia/Kolkata`).

| Metric | Formula (per day unless stated) | Source (read only by the rollup) | Dimensions |
|---|---|---|---|
| `orgs.byStatus` | organisations by status at the end of the day | `Organization.status` | status |
| `hospitals.byStage` | organisations by pipeline stage at the end of the day | `PlatformLead.stage` (console's own table) | stage |
| `doctors.verified` | doctor profiles with `verificationStatus = VERIFIED` at the end of the day | `DoctorProfile` | specialty, language, state |
| `doctors.queue` | verification cases open at the end of the day, by age band (<2 d, 2–7 d, >7 d) | `DoctorVerificationCase` | ageBand |
| `doctors.listed` | listed and verified profiles | `DoctorProfile.listed` | specialty, state |
| `doctors.complete` | listed profiles with a specialty, a language, a qualification and an active location | `DoctorProfile` and relations | — |
| `patients.accounts` | person accounts (role SELF) not ended, at the end of the day | `PersonAccount` | language, ageBand, state |
| `patients.signups` | person accounts created that day | `PersonAccount.createdAt` | language, state |
| `patients.active` | distinct patient users with a session seen that day (DAU); WAU and MAU are the same over 7 and 30 days, stored on the last day of each | `UserSession.lastSeenAt` (role PATIENT) | — |
| `funnel.*` | of the persons who signed up that day: verified (an active patient link), first upload, a record confirmed, a first booking or share, a household created; each counted on the sign-up day | `PersonAccount`, `PersonPatientLink`, `PersonDocument`, `ExtractedFact`, `Appointment`, `RecordShare`, `Household` | step |
| `cohort.retained` (Console 3) | for each sign-up week in the last 13 (India weeks, Monday 00:00 IST): its size (week 0) and, for weeks 1–12, how many of that cohort were **active** in that week. **Active** = any patient action: a session started or seen, a document uploaded, a fact reviewed (confirmed, corrected or rejected), a share created, or an AI question asked as themselves. A snapshot as of each day (so a backfill reproduces it). Shown: a count under 5 as "<5"; a percentage only where both counts behind it are 5 or more | `PersonAccount`, `UserSession`, `PersonDocument`, `ExtractedFact`, `RecordShare`, `AiInteraction` | cohortWeek, weekOffset |
| `staff.weeklyActive` (Console 3) | hospital staff (any staff role) with a session seen in each of the last 12 India weeks, per organisation and staff role; a snapshot as of each day | `UserSession`, `FacilityMembership`, `User.role` | week, organisationId, role |
| `ai.facilityBudget` (Console 3) | each facility's tokens (input + output) that day, with its daily budget (`ai.daily_token_budget`, as resolved for the facility) as the sum; the screens show use, budget and share (under 5 tokens shows <5) | `AiInteraction` | organisationId, facilityId |
| `ai.personBudget` (Console 3) | how far people's AI use got against their daily budget (`ai.person_daily_token_budget`) that day, in bands: under 50%, 50–80%, 80–100%, at the limit; a count of people per band, never who | `AiInteraction` | kind |
| `ai.provider` (Console 3) | model calls per provider and outcome that day (Tier 0 answers call no model and aren't counted), with total latency as the sum; the screen shows requests, error rate and average latency (under 5 requests: <5, no rate or latency) | `AiInteraction` (`provider`, `outcome`, `latencyMs`) | model (the provider), outcome |
| `ai.providerLastOk` (Console 3) | each provider's last successful call (epoch seconds); "pending" on screen while the mock providers are active | `AiInteraction` | model (the provider) |
| `households.*` | households open; members by type (adult, child, dependent adult); proxies (members acting for another) | `Household`, `HouseholdMember` | memberType |
| `app.language` | person accounts by app language | `Person.preferredLanguage` | language |
| `app.device` | sessions started that day by device class and OS (from the user agent, classified; the string itself is never kept) | `UserSession.device` | device, os |
| `records.uploaded` | person documents uploaded | `PersonDocument.uploadedAt` | documentType |
| `records.steps` | document processing steps finished, by step, language and outcome | `DocumentProcessingStep` | step, language, outcome |
| `records.processingMs` | sum and count of upload-to-done times (the average is sum ÷ count) | `DocumentProcessing.startedAt/completedAt` | — |
| `records.confirmed` / `records.conflicts` | extracted facts confirmed by the person; facts that conflicted with the record | `ExtractedFact` | — |
| `records.failures` | failed processing by error code | `DocumentProcessingStep.error` | reason |
| `ai.requests` | AI interactions | `AiInteraction` | mode, model, organisation, facility, outcome |
| `ai.costMicroUsd` | sum of estimated cost | `AiInteraction.estimatedCostMicroUsd` | mode, model, organisation, facility |
| `ai.tokens` | sum of input + output tokens | `AiInteraction` | organisation, facility |
| `activity.*` | admissions, OPD encounters, check-ins, lab and imaging orders, invoices issued | `Admission`, `Encounter(type OPD)`, `Appointment(checked in)`, `LabOrder`, `Invoice` | organisation, facility |
| `bookings.*` | appointments booked; no-shows | `Appointment` | facility |
| `directory.noResult` | directory searches with no result (specialty, language, city only) | `DirectorySearchMiss` (new; written by the directory) | specialty, language, city |
| `signins.failed` | failed sign-ins (Phase 8b) | `FailedSignIn` | surface, reason |
| `outbox.backlog` | events waiting at the hour, per lane | `DomainEventOutbox` | lane |
| `db.bytes` | database size at the hour | `pg_database_size` | — |

KPI tiles (Overview) and their sources:
- **Hospitals:** live / pilot / onboarding from `hospitals.byStage`.
- **Active doctors:** from `doctors.verified`.
- **Patients:** patient accounts and weekly active patients from `patients.*`.
- **Records uploaded:** from `records.uploaded`.
- **AI:** questions and cost from `ai.*`.
- **Error rate:** dead letters ÷ events processed, from the outbox rollup; request error rate is entered from Vercel (§14 i).
- **Open incidents:** `PlatformIncident`.
- **Launch blockers:** checklist items blocking launch, from `LaunchItem`.

Each tile shows the period's value, the previous period's value and the change.

## 10. Rollups

- **Tables.**
  - `PlatformMetricDaily(metric, day, dimKey, dims json, value bigint, sum bigint?)` and `PlatformMetricHourly(metric, hour, dimKey, dims, value)`.
  - Each is unique on (metric, bucket, dimKey).
  - `dimKey` is the dimensions' canonical JSON.
  - Counts and sums only. **No column, key or dimension value holds a person, patient, user or account id**; a dimension is a category (mode, language, state, stage…) or an organisation or facility id. A unit test rejects any metric definition with an id-shaped dimension other than organisation and facility, and a gate scans every row.
- **Computed, not incremented.** A bucket's rows are recomputed from the source for that bucket and replace what was there (upsert of absolute values; dimension values that vanished are deleted). So a re-run, a redelivered event or a backfill changes nothing.
- **The job:** a `MetricsRollupRequested` event, emitted by the tick each hour and processed on the **bulk lane** (after live events).
  - Its consumer recomputes the current and previous hour, today and yesterday.
  - `npm run metrics:backfill -- --from <date>` recomputes every day from a date, in order, resumably.
- **Freshness:** the console shows "as of" the newest bucket.

## 11. Small-number suppression

- **The rule:**
  - In any breakdown, a count from 1 to 4 shows as "<5".
  - Zero shows as 0.
  - If exactly one cell in a breakdown is suppressed and the total is shown, the next-smallest cell is suppressed too, so no cell can be worked out by subtraction.
  - Sums that come from a suppressed count (cost, tokens) are suppressed with it.
  - Totals of a breakdown with fewer than 5 overall show "<5".
- **Where it applies:**
  - Every console view and every CSV export, by one function (`src/lib/platform/metrics/suppress.ts`), applied server-side before anything leaves the server.
  - Charts get the suppressed values; a suppressed point is drawn as missing, with "<5" in the table view.
- **What it doesn't apply to:**
  - Platform-operational numbers about the company itself (hospitals in the pipeline, platform staff, incidents, tickets, costs, outbox, database size).
  - It does apply to everything about patients and doctors.

## 12. Shared features (every screen)

- **Time range:** today, 7 days, 30 days, 90 days, 12 months or a custom range, always with the previous period of the same length for comparison.
- **Filters:** organisation, facility, state or city, language and role, where the metric has that dimension. Ranges and filters live in the URL, so a view can be shared.
- **Charts:** charts (recharts), each with a "table" toggle showing the same suppressed data.
- **Drill-down:** every number links to its detail page.
- **CSV export:** exports what's on screen: aggregates only, already suppressed. Each export needs a typed reason and is recorded in the console's audit log, with its event.
- **Saved views:** each member can save a screen, its range and its filters under a name.
- **Global search:** hospitals, facilities, doctors (by name or registration, professional data only), platform staff, settings and screens. **Never patients**: the support lookup stays separate.
- **Usability:** keyboard shortcuts (`/` search, `g` then a letter to go to a screen, `?` help); light and dark mode; works on a phone.

## 13. Console-owned tables (no patient data)

| Table | What it holds |
|---|---|
| `PlatformLead`, `PlatformLeadEvent` | The hospital pipeline: stage, owner, next step, due date, notes, hospital-side business contacts; every stage change. |
| `PlatformNote` | The team's notes on a hospital. |
| `LaunchItem`, `LaunchItemEvent` | The launch trackers (§14 h): pre-launch checklist, ASVS fails, clinical sign-off, native-speaker review, legal, external applications, real-provider steps. Each item has an owner, due date, status, a blocking flag, an evidence link and a progress %. |
| `SupportTicket`, `SupportTicketEvent` | Internal tickets: by hospital or account id, never clinical content. |
| `Announcement` | Draft, preview and send to hospital admins (in-app and email). Sending to every hospital is dangerous (two-person). |
| `FeatureFlag`, `FacilityFeature` | Per-hospital rollout. Flags marked dangerous keep the two-person rule. |
| `CostEntry` | Monthly cost by component, entered or imported by owners. AI cost comes from the rollup. |
| `ConsoleSavedView` | A member's saved views. |
| `VercelDeployment` (Console 3) | Vercel deploy history, imported on the hourly job with a read-only token: id, state, target, URL, commit. No secret; the token is never stored (RUNBOOK §9). |

Every change to these is a console action: role-checked, written to the append-only audit log, with its event.

## 14. Screens

- **a. Overview.**
  - The KPI tiles (§9) with trend sparklines and change against the previous period.
  - An alerts strip: failed-sign-in alerts (Phase 8b), dead letters, outbox lag, AI budgets near their limit, demo accounts present, incidents open, and dangerous actions pending.
- **b. Hospital page** (per organisation and facility).
  - Onboarding stage and timeline (from the pipeline); staff counts by role; authenticator enrolment progress.
  - Activity trends (admissions, OPD visits, check-ins, orders, bills); AI usage, cost and token-budget use.
  - Switches and status: the per-facility AI switch, offline-ward status, integrations status.
  - Knowledge documents: counts, pending approvals and ingestion failures.
  - People and history: support tickets, the audit trail of console actions on it, and the team's notes.
- **c. Pipeline (CRM).**
  - Stages: lead → contacted → demo → pilot agreed → onboarding → live → paused / churned.
  - Each lead has an owner, next step, due date, notes, and hospital-side business contacts.
  - Board and list views, with stage-change history.
  - Moving to **live** needs the onboarding checklist complete.
- **d. Growth and patients:**
  - the funnel;
  - weekly cohorts and retention;
  - DAU / WAU / MAU;
  - households and proxies;
  - language mix;
  - device and OS mix;
  - India by state, **as a table, not a drawn map** (Console 3 decision). Maps of India published in India must follow the Survey of India's official boundaries, so a drawn map waits for officially compliant boundary data, reviewed before use (pre-launch checklist item 38, non-blocking). Until then the same suppressed counts show as a table by state.
  All suppressed.
- **e. Doctors:**
  - verification queue with ageing;
  - doctors by specialty, language, city and state;
  - booking volume and no-show rate;
  - profile completeness;
  - directory searches with no result: the top specialty-and-language gaps (Console 3). Only the requested specialty and language are recorded, each from the fixed lists; never free text, who searched, an account or the search point.
- **f. Records pipeline:**
  - uploads per day;
  - OCR, translation and extraction success by language and document type;
  - average processing time;
  - confirmation and conflict rates;
  - failure reasons.
- **g. AI and quality:**
  - usage and cost by mode, model, organisation and facility;
  - budgets: each facility's tokens against its daily budget (also on its hospital page), and people's budget use in bands (Console 3);
  - provider health: requests, error rate, average latency and the last successful call per provider, from the accounting rows; "pending" while the mock providers are active (Console 3);
  - abstention and refusal rates;
  - the full evaluation history as charts (`runs.json`, the dev reports and `real-runs.json`);
  - per-language switches with their evaluations;
  - per-facility switches.
- **h. Launch readiness.** Trackers (`LaunchItem`):
  - the pre-launch checklist;
  - ASVS fails;
  - clinical sign-off;
  - native-speaker review per language, with progress;
  - legal review;
  - external applications;
  - the real-provider plan's steps.
  Owners and admins edit them; every edit is audited.
- **i. Infrastructure and cost:**
  - monthly cost by component against budget, with a forecast (`docs/COST_BENCHMARK.md` as the starting forecast);
  - database size and growth; storage used;
  - outbox backlog per lane; p95 latency and error trends (imported);
  - deploy history; the last restore drill.
  - Console 3: deploy history, errors per hour and p95 latency per hour are imported from Vercel on the hourly rollup job, only when a read-only `VERCEL_TOKEN` and `VERCEL_PROJECT_ID` are set (RUNBOOK §9); until then the screen says "pending: no Vercel token". The import is tested against a mocked API (`verify-postgres-vercel-import`); its errors/latency endpoint is the one to confirm on the first real run.
- **j. Support:**
  - tickets with status, owner, SLA ageing, linked hospital and tags;
  - patient tickets show account status only.
- **k. Communications:**
  - announcements to hospital admins, sent in-app and by email;
  - sending to all is two-person;
  - maintenance notices are linked to maintenance mode.
- **l. Team:**
  - platform staff, roles, last active, authenticator status;
  - pending invites;
  - the activity feed per person.
- **m. Releases and flags:**
  - per-hospital feature rollout, audited;
  - flags marked dangerous are two-person.

## 15. Gates

- **Rollups:**
  - a re-run changes nothing;
  - no rollup row holds an id of a person, patient, user or account;
  - a backfill equals the incremental result.
- **Suppression:** every breakdown on every screen and export, including the subtraction case.
- **The canary crawl:** every new page, API response and CSV export.
- **Pages and performance:** axe on every screen; perf:gate budgets for the heaviest screens at perf-seed volume.
- **Browser journeys:**
  - drill-down from an overview tile to a hospital page;
  - moving a pipeline lead to pilot;
  - a suppressed "<5" breakdown;
  - a CSV export (audited, suppressed);
  - an announcement needing a second approver;
  - a checklist item updated;
  - a viewer who can see everything and change nothing.
- **Console 3:**
  - cohorts: a cohort of 6 with 5 back in week 1 shows 5 (83%); a cohort of 3 shows <5 and no percentage, on screen and in the export (`verify-postgres-console-metrics` R7);
  - filters: each screen has exactly the dropdowns for its dimensions; a role filter changes a hospital's weekly staff; a saved view keeps its filters (R8);
  - directory gaps: no identifying field is ever stored; only specialty and language (`verify-postgres-directory-gaps`);
  - AI budgets and provider health, suppressed on screen and in the export (`verify-postgres-console-ai-budgets`);
  - the Vercel import against a mocked API: idempotent; the token is in no row, log or page (`verify-postgres-vercel-import`);
  - every console screen at phone width: no sideways scroll, every action reachable, axe clean (`e2e/console-phone.spec.ts`); the nine heaviest screens at 300 ms in perf:gate.

---

# Command centre (platform/command-centre)

- **Status:** design, written before the code, then built on branch `platform/command-centre` (2026-12-03). Everything above still holds; this adds to it and, where it says so, replaces it.
- **Goal:** the owner can track the whole platform from one place, generate internal reports, and control everything from one account, without weakening security and without the console ever showing a patient's clinical data.
- **Rules that never change** (§8 restated): no clinical content; "<5" suppression everywhere, reports and exports included; aggregates only, except the existing support lookup; the canary crawl covers every new route, report and export; secrets are shown only as "set" or "not set"; the append-only audit covers every action, including generating and downloading a report.

## 16. One account, full control

### 16.1 The owner sees and does everything

`PLATFORM_OWNER` holds every console capability (§2). No screen, tile, report or action is hidden from an owner. Every new screen in this section is visible to every console role (viewers included, read-only), and every new action is open to the owner.

### 16.2 Single-owner mode

**When it applies.** Single-owner mode is on while the console has exactly one owner, no admin, and the requester is that owner (`otherApprovers()` is empty). Once a second owner or an admin with an authenticator exists, single-owner mode is off and the two-person rule (§4) applies as before, to every dangerous kind.

**The dangerous list in single-owner mode** (`SINGLE_OWNER_GUARDED`):
- turning on the real-data switch, a per-provider PHI flag, the external-knowledge setting or a per-language AI switch (`REAL_DATA_ON`, `PHI_ANTHROPIC_ON`, `PHI_VOYAGE_ON`, `EXTERNAL_KNOWLEDGE_ON`, `LANGUAGE_ON`);
- recording or revoking clinical sign-off (`CLINICAL_SIGNOFF_RECORD`, `CLINICAL_SIGNOFF_REVOKE`);
- suspending or offboarding a hospital (`ORG_SUSPEND`, `ORG_OFFBOARD`);
- turning the global AI switch back on (`AI_RESUME`);
- changing owners or admins (`MEMBER_GRANT_PRIVILEGED`, `MEMBER_REMOVE_PRIVILEGED`).

**What each needs** (all three, or it is refused and the refusal is audited):
1. **A passkey or hardware security key** (WebAuthn, §16.3), asserted for this request. The assertion's challenge is bound to the action's kind and parameters, so an assertion for one action can't be replayed for another.
2. **A fresh authenticator code** in the request itself (§2).
3. **A 1-hour wait**, replacing the 24 hours of §4.3:
   - the owner is emailed when it is requested and again when it runs;
   - the email says what was requested and when it runs; it never carries a link that acts;
   - the owner (or any non-viewer member) can cancel it from the console (Approvals, the notifications centre, or the pending banner) until it runs;
   - it runs at the first tick after the hour, as the requester, in one transaction with its event and audit row (as today).

**Everything else the owner does is instant**, with the authenticator step-up where it already applies. In single-owner mode that includes the three kinds that are dangerous today but not on the list above: `FACILITY_TIME_ZONE`, `ANNOUNCE_ALL` and `FLAG_ON_DANGEROUS`. They run at once after a fresh authenticator code, and are audited as `dangerous.<kind>` with outcome `DONE`, mode `SINGLE_OWNER_INSTANT`.

**Back to two people.** Mode is decided per request from the live membership, never stored as a setting. A pending single-owner action keeps its 1-hour clock if a second owner joins meanwhile; the second owner can approve it at once (two-person) or cancel it.

**Without a passkey.** An owner with no active passkey can't request a guarded kind in single-owner mode. The console answers "Add a passkey or security key first" and links to the security-keys screen. Nothing waits.

| Mode | Guarded kinds | Other dangerous kinds | Everything else |
|---|---|---|---|
| Single owner | passkey + fresh code + 1-hour wait, emails, cancellable | fresh code, instant | instant (step-up where it already applies) |
| Two or more owners/admins | two-person, each with a fresh code (§4) | two-person (§4) | unchanged |

### 16.3 Passkeys for platform staff

- **What:** WebAuthn credentials (a platform passkey or a hardware security key), added as a new step-up factor alongside the authenticator app. TOTP stays mandatory for sign-in; passkeys add to it and replace nothing.
- **Enrolment:** Settings → Security keys. Adding a key needs a fresh authenticator code. The screen recommends at least two keys (one kept somewhere safe), and warns while a member has fewer than two.
- **Protocol:** relying party id is the console host's name (`ADMIN_HOST` without the port); the origin is checked against the console's own origin; attestation `none`; user verification required; algorithms ES256 (-7), EdDSA (-8) and RS256 (-257). The challenge is 32 random bytes, stored server-side for 5 minutes, used once. The sign counter is stored and must increase when the authenticator reports one (a clone check).
- **Storage:** `PlatformPasskey`: credential id, the COSE public key, sign count, transports, a name the member gives it, created, last used, revoked. No private material exists server-side.
- **Management:** rename and revoke (revoking needs a fresh authenticator code). Every add, rename, revoke and failed assertion is audited, with its event.
- **Recovery:** RUNBOOK.md §12. A lost key is revoked by its owner from another key's session, or by a second owner. With one owner and every key lost, the owner enrols a new key with their authenticator code. That is enough because the guarded actions still wait an hour, email, and can be cancelled. If the authenticator is lost too, the documented break-glass is a database-level reset by two company directors, never a web route.

### 16.4 Gates

- `verify-postgres-single-owner` (S1–S8):
  - a guarded action without a passkey is refused;
  - an assertion for another action, or with an old challenge, is refused;
  - with passkey and code: pending, `executeAfter` one hour out, the owner emailed;
  - it doesn't run before the hour; it runs after it and the owner is emailed again;
  - cancel before the hour stops it;
  - a non-guarded dangerous kind runs at once in single-owner mode;
  - once a second owner exists, the same request goes back to two-person (no `executeAfter`);
  - every step is audited, with its event.
- `src/lib/platform/webauthn.test.ts`: registration and assertion verified against keys made in the test (ES256, EdDSA and RS256), plus wrong origin, wrong rp, missing user verification, a replayed challenge and a decreasing counter.
- Browser journey: the owner adds a passkey (Chromium's virtual authenticator), requests a guarded action with passkey and code, sees the 1-hour wait, and cancels it.

## 17. Console design system

The console gets one design system, written here first and then applied everywhere. One-off styles are replaced.

### 17.1 Tokens

CSS custom properties on `[data-console]`, with a dark set under `.dark [data-console]` (the theme follows the system setting, and a toggle overrides it, stored per user). Tailwind reads them through `@theme` (`bg-surface`, `text-ink-2`…).

| Token | Light | Dark | Use |
|---|---|---|---|
| `--c-bg` | `#f6f7f9` | `#0b0f14` | page |
| `--c-surface` | `#ffffff` | `#121821` | cards, tables |
| `--c-surface-2` | `#f0f2f5` | `#18202b` | table heads, hovers, the sidebar |
| `--c-line` | `#dde1e7` | `#273140` | borders |
| `--c-ink` | `#0f1720` | `#e8edf3` | primary text (≥ 15:1) |
| `--c-ink-2` | `#3d4a5a` | `#b4c0cf` | secondary text (≥ 7:1) |
| `--c-ink-3` | `#5b6878` | `#8e9bab` | captions (≥ 4.5:1 on surface) |
| `--c-accent` | `#0b6e79` | `#4fc3cf` | links, focus, selected, the primary series |
| `--c-accent-ink` | `#ffffff` | `#04252a` | text on accent |
| `--c-good` / `--c-warn` / `--c-bad` | `#1d6b3a` / `#8a5a00` / `#b42318` | `#6fd49a` / `#f2c14e` / `#ff8a80` | status text and badges (each ≥ 4.5:1 on surface and on its tint) |
| `--c-focus` | `#0b6e79` | `#7fdbe4` | the 2 px focus ring, 2 px offset |

The chart series palette is six colours with checked contrast against both surfaces (`--c-s1`…`--c-s6`). Series also differ by dash pattern, so colour is never the only cue. Comparison overlays are the same hue, dashed, at 60%.

### 17.2 Type and spacing

- **Type scale** (system UI font; no web fonts, per the CSP): 12 caption · 13 small and table · 14 body · 16 card title · 20 section · 24 page title · 30 KPI value. Line heights 1.35–1.5. Tabular figures for every number.
- **Spacing:** a 4 px base: 4, 8, 12, 16, 24, 32, 48. Cards 16 px padding; page gutter 16 px (phone) and 24 px (desktop). Radius 8 px for cards, 6 px for controls.
- **Motion:** 120–200 ms ease-out for the drawer, the modal and the palette. Under `prefers-reduced-motion` there is no motion, only instant changes.

### 17.3 Components

All are in `src/components/console/ds/`. Server components unless they need state.

| Component | What it is |
|---|---|
| `KpiTile` | label, value (suppressed-aware), previous period and change, sparkline, drill-down link, state |
| `ChartCard` | title, chart (line / bar / stacked / area), table toggle, comparison overlay, deploy and incident annotations, hover details, export |
| `DataTable` | sorting, column choice, density toggle, sticky header, pagination (server for large sets), row drill-down in a `Drawer`, keyboard rows |
| `FilterBar` | the range (with comparison) and the filters of §12, in the URL |
| `Drawer` | side panel for drill-down; focus trapped, Esc closes, focus returns |
| `Modal` | confirmation and dangerous-action dialogs; focus trapped |
| `EmptyState` | what's missing and what to do next |
| `Skeleton` | loading placeholders the size of what they replace (every route has a `loading.tsx`) |
| `ErrorState` | what failed, a retry, and the error id (never the message) |
| `PendingState` | "pending: no key" for data waiting on a token (Vercel, GitHub, CI import) with the runbook step |
| `Badge` | neutral / good / warn / bad / info, always with text |
| `Timeline` | dated entries (incidents, a lead's stages, a pending action's life) |

### 17.4 Navigation and shell

- **Sidebar:** collapsible, grouped by area: Overview, Hospitals, Patients, Doctors, Operations, AI, Platform internals, Security, Compliance, Business, Reports, Settings. The collapsed state is kept per user. On a phone it is a drawer behind a menu button.
- **Breadcrumbs** on every screen below the top level.
- **Confirmations:** an action's answer shows beside its form. When the action takes that form off the screen (a retried dead letter leaves the list), the answer moves to a bar under the header and stays until it is dismissed, replaced by the next action, or the member leaves the screen.
- **Command palette** (Ctrl/Cmd-K): jump to any screen, hospital, report or setting; run safe actions (generate a report, pause the live refresh, switch theme, pin the current screen to home). Dangerous actions are never runnable from the palette: it opens their screen instead.
- **Recent items and favourites**, per user, in the palette and the sidebar.
- **Notifications centre** (the bell): alerts (§14 a), pending dangerous actions with their countdown and a cancel button, scheduled reports ready, waivers expiring within 14 days, and checklist items due within 7 days. Read state is kept per user.
- **Near-live data:** the overview and the internals screens refresh every 30 s by polling (`router.refresh()`, no new service). They show "updated hh:mm:ss" and a pause button; the refresh pauses while the tab is hidden.
- **Home:** a customisable owner dashboard. Any tile or chart from any area can be pinned, moved and resized (S / M / L), with buttons as well as dragging so the keyboard can do it. Layouts are saved per user (`ConsoleUserPref.layout`). The default layout is the current overview.
- **Every screen** has designed empty, loading, error and "pending: no key" states; passes axe; works at 360 px wide without sideways scroll; respects reduced motion; and stays inside perf:gate's 300 ms at perf-seed volume. Client code is split per area: each area's charts load only on its routes.

## 18. Track everything, A to Z

Every metric below is a **count or a sum per bucket and dimension** in `PlatformMetricDaily` (§10): computed, not incremented, backfilled by `npm run metrics:backfill`, suppressed by §11, with no person id in any row. The exceptions are the live system views in 18.3 and 18.4. Those read only system metadata (the outbox's ids and statuses, Postgres catalogues), never a person or clinical row, and are marked **live** below.

Times: India days. For **durations**, the row's `value` is the number of intervals and `sum` the total minutes. The screen shows the average (sum ÷ count), and the median and 90th percentile estimated from a `band` dimension (<15 m, 15–30 m, 30–60 m, 1–2 h, 2–4 h, 4–12 h, >12 h). Every duration, count and rate is suppressed when its count is under 5.

### 18.1 Hospital operations (per organisation and facility)

| Metric | Formula (per day) | Source (rollup only) | Dimensions |
|---|---|---|---|
| `ops.opd.visits` | OPD encounters registered | `Encounter(type OPD).registeredAt` | org, facility |
| `ops.opd.wait` | OPD-doctor queue entries started that day; minutes from entering the queue to the consultation starting | `QueueEntry(queueType OPD_DOCTOR).enteredAt → startedAt` | org, facility, band |
| `ops.ed.arrivals` | ED encounters registered | `Encounter(type ED).registeredAt` | org, facility |
| `ops.ed.toTriage` | ED arrivals triaged that day; minutes from registration to the first triage assessment | `Encounter.registeredAt → TriageAssessment.createdAt` (first) | org, facility, band |
| `ops.ed.toDoctor` | ED queue entries started that day; minutes from registration to the doctor starting | `Encounter.registeredAt → QueueEntry(queueType ED).startedAt` | org, facility, band |
| `ops.admissions` | admissions | `Admission.admittedAt` | org, facility |
| `ops.discharges` | discharges completed, with length of stay in hours as the sum | `Discharge.dischargedAt`, `Admission.admittedAt` | org, facility |
| `ops.beds` | beds by status at the end of the day; occupancy = OCCUPIED ÷ all | `Bed.status` (snapshot) | org, facility, status |
| `ops.ot` | theatre minutes scheduled that day (sum) by status; utilisation = completed or in-progress minutes ÷ (theatres × 600 staffed minutes) | `SurgerySchedule`, `OperatingTheatre` | org, facility, status |
| `ops.lab.tat` | lab results that day; minutes from order to result | `LabOrder.orderedAt → LabResult.resultedAt` | org, facility, band |
| `ops.rad.tat` | imaging reports that day; minutes from order to report | `ImagingOrder.orderedAt → ImagingReport.reportedAt` | org, facility, band |
| `ops.critical.ack` | critical results that day; minutes to acknowledgement; status acknowledged or open | `LabResult` / `ImagingReport` (`isCritical`, `resultedAt`/`reportedAt` → `acknowledgedAt`) | org, facility, kind (lab, imaging), status, band |
| `ops.pharmacy.dispensed` | dispensing records by status | `DispensingRecord.createdAt` | org, facility, status |
| `ops.medRound` | doses due that day by outcome; completion = GIVEN ÷ (all − CANCELLED) | `MedicationAdministration.scheduledAt`, `status` | org, facility, status |
| `ops.billing.raised` | invoices issued; sum = total in minor units | `Invoice.issuedAt`, `totalMinor` | org, facility |
| `ops.billing.collected` | payments received (not voided); sum = amount in minor units | `Payment.receivedAt`, `amountMinor` | org, facility |
| `ops.preauth` | pre-authorisations decided that day by outcome; sum = minutes from request to decision | `PreAuthorization.requestedAt → decidedAt` | org, facility, status |
| `ops.noShow` | appointments scheduled that day by outcome; no-show rate = NO_SHOW ÷ (all − CANCELLED) | `Appointment.scheduledStart`, `status`, `noShowAt` | org, facility, status |

Billing is never per patient: counts and totals per facility and day only.

### 18.2 Patient platform

| Metric | Formula | Source | Dimensions |
|---|---|---|---|
| `patients.signupSource` | accounts created, by source: `hospital` when the person existed at least a day before the account (the hospital registered them first), else `self` | `PersonAccount.createdAt`, `Person.createdAt` | source, language |
| `patients.links` | patient links created, by status (verification and linking success = ACTIVE ÷ all) | `PersonPatientLink` | status |
| `records.uploaded`, `records.confirmed` | as §9 | | |
| `shares.created` / `shares.ended` | shares created / ended, by kind and category (one row per category on the share) | `RecordShare` | kind, category, status |
| `consents.decided` | consent decisions by status (granted = ACTIVE, revoked or lapsed) and scope category | `PersonConsent` | status, category |
| `households.*`, `proxies.byStatus` | households and members (§9); proxy grants by status | `ProxyGrant` | status |
| `bookings.*` | as §9 | | |
| `scanShare.checkins` | Scan and Share check-ins by status | `ScanShareCheckIn.createdAt` | org, facility, status |
| `persons.closing` | closures waiting, by age band (<7 d, 7–21 d, 21–30 d) | `Person` closure dates | ageBand |
| `dsr.requests` | data-subject requests by kind and age band (closures today; access and correction once that flow exists, §7.3) | the closure rows | kind, ageBand |

### 18.3 Workflow spine internals

- **Event explorer** (live): event types with counts by status over the range, the oldest waiting, and attempts. The list shows event id, type, version, aggregate type and aggregate id, lane, status, attempts, times and the error **code**, and nothing else: never the payload, the error message, the person id or the actor.
- **Dead letters**: inspection by type and consumer, with **retry** (an owner, admin or support member; a typed reason; audited, with its event). It reuses the hospital enterprise-events retry, which puts the event back to RETRY with its attempts reset.
- **Per consumer** (rollup): `spine.deliveries`, deliveries by consumer and status per day, plus throughput per hour (`spine.throughput`, hourly).
- **Outbox lanes** (rollup `outbox.backlog`, hourly, as §9) and the live lane view (live and bulk).
- **Cron and worker runs**: `PlatformJobRun`, one row per tick: start, duration, outcome, and each step's counts (numbers only). Kept 30 days.

### 18.4 System internals (live, system catalogues only)

| View | Source | Notes |
|---|---|---|
| Table sizes and growth | `pg_total_relation_size` per table (live); `db.tableBytes` daily rollup for growth | top 50 |
| Index usage and bloat | `pg_stat_user_indexes` (scans, size); `pg_stat_user_tables` (`n_dead_tup ÷ n_live_tup` as the bloat estimate) | unused indexes over 1 MB flagged |
| Slow query fingerprints | `pg_stat_statements` when the extension is installed, else "pending: pg_stat_statements not installed" | every query text normalised by `fingerprint()`: string, number, list, uuid, email and phone literals become `?`; the text is capped at 300 characters. A gate proves no literal survives |
| Connection pool | `pg_stat_activity` counts by state for this database, against `max_connections` | |
| Migrations | `_prisma_migrations` (name, applied, finished) for this environment, labelled by `APP_ENV` / `VERCEL_ENV` | other environments: their own console |
| Configuration | every setting the app reads, as "set" / "not set". Non-secret settings show their value only if on the explicit `SAFE_TO_SHOW` list | a gate fails if a secret's value appears |
| API route metrics | per route: calls, p50 / p95 / p99, error rate. Production: the Vercel import per route when `VERCEL_TOKEN` is set, else "pending: no Vercel token". Beside it, CI's own measurements from perf:gate (`.perf-report/latest.json`) | |
| Error explorer | `PlatformErrorGroup`: every `logError` grouped by (kind, route, error class or code): count, first and last seen. The message is never stored, only a fingerprint of it after scrubbing (digits, emails, phones, uuids, tokens removed) | a gate logs an error carrying a canary and checks it is absent |
| Storage | storage objects by bucket: count and bytes (rollup `storage.bytes`, from the documents' recorded sizes) | |
| Background jobs | `PlatformJobRun` (18.3) | |

### 18.5 Security posture

| Metric | Source |
|---|---|
| Failed sign-ins and lockouts | `signins.failed` (§9), console lockouts from the audit log |
| Authenticator and passkey coverage by role | `security.mfaCoverage` (daily snapshot: users by role with and without an authenticator); passkeys by console role (console's own table) |
| Active sessions | `security.sessions` (daily snapshot: live sessions by role) |
| Rate-limit hits | `RateLimitHit` (new): hits by bucket prefix per hour (the key's prefix only, never the address or account) |
| Access requests and break-glass | `security.accessRequests` (by status), `security.breakGlass` (by status), per day |
| ASVS status | `docs/SECURITY_CHECKLIST.md` summary |
| Dependency audit and secret scan | CI's `security/` outputs and `security/audit-waivers.json` |
| Latest ZAP result | the CI import (§18.7) or "pending" |
| Waivers with expiry | `security/audit-waivers.json` (review dates); expiring within 14 days goes to notifications |
| Key versions in use and their age | MFA rows per key version (`security.mfaKeyVersions`, daily snapshot) and the oldest enrolment on each; the configured current version; other keys "set / not set" |

### 18.6 AI and quality

Usage, cost, budgets, provider health, the evaluation history, and language and facility switches as §14 g. Plus:
- abstention and refusal rates from `ai.requests` by outcome;
- knowledge pipeline health: `knowledge.ingest` (documents by status per organisation);
- every section of the AI screen is also a dashboard tile.

### 18.7 Engineering

- **CI runs and durations, deploys and open PRs:** from the GitHub API (`GITHUB_TOKEN`, read-only, on the hourly job) into `EngineeringRun` and `EngineeringPr`. Until it's set, "pending: no GitHub token".
- **Gate pass rates and flaky gates:** `EngineeringGateResult`, imported from `.verify-report` history. CI posts each run's `report.md` summary to `POST /api/console/ci-import` with `CI_IMPORT_TOKEN`; locally, `npm run console:ci-import` imports `.verify-report/runs/*`. A gate is **flaky** when it both passed and failed on the same commit.
- **Test counts:** from the same import (unit tests and gates per run).
- **Deploys:** `VercelDeployment` (Console 3).

### 18.8 Business and finance

| Metric | Formula |
|---|---|
| Cost to serve per hospital (month) | infrastructure share + AI cost. Infrastructure share = that month's non-AI `CostEntry` total × the hospital's share of `activity.*` events that month. AI cost = `ai.costMicroUsd` for the organisation |
| Monthly cost against budget and forecast | `CostEntry` by component against the budget line; forecast = month-to-date × days in month ÷ days elapsed (the starting forecast is `docs/COST_BENCHMARK.md`) |
| Pipeline value and stage conversion | `PlatformLead.expectedMonthlyValueMinor` (new, optional) summed by stage; conversion = leads that reached stage N+1 ÷ leads that reached stage N, from `PlatformLeadEvent` |
| Cohorts and retention | §9 `cohort.retained` |

Cost and pipeline are company numbers, so they are not suppressed (§11). Per-hospital AI cost is suppressed with its request count.

### 18.9 Compliance

The pre-launch checklist, clinical sign-offs, native-speaker reviews, legal items and external applications (`LaunchItem`, §13). Data-subject requests (18.2), with ageing against the 30-day deadline. Retention jobs: the purge steps of each tick, from `PlatformJobRun`. The last restore drill: a `LaunchItem` of kind `RESTORE_DRILL`, with its date and evidence.

### 18.10 Metric gates

`verify-postgres-command-centre` (M1–M6) runs the rollups over seeded synthetic hospital-operations and patient-platform data and checks:
- each new metric equals its formula computed by hand;
- no rollup row's dimensions or keys hold a person, patient, user or account id (a scan of every row);
- a facility with 3 events shows "<5" on screen, in the export and in every report;
- a re-run and a backfill change nothing.

## 19. Internal reports

- **Templates** (`src/lib/platform/reports/templates.ts`), each a list of sections built from the same suppressed builders as the screens:
  - `WEEKLY_BUSINESS`: growth, hospitals, pipeline, cost;
  - `MONTHLY_BOARD`: KPIs, cohorts, unit economics, milestones (launch items), risks (open incidents, launch blockers, waivers);
  - `SECURITY`: posture, incidents, sign-in anomalies, waivers;
  - `COMPLIANCE`: checklist, sign-offs, data-subject requests, retention;
  - `AI_QUALITY`: evaluations, abstention, cost, switches;
  - `HOSPITAL_OPERATIONS`: §18.1 for one organisation (a required filter);
  - `ENGINEERING`: CI, gates, deploys.
- **Generation:** pick a time range and filters → the report is built server-side, **already suppressed**, and stored as a version in `PlatformReport` (template, range, filters, the built JSON, who, when). It renders as a print-ready page (`/console/reports/<id>`, print CSS) with charts. PDF (`pdf-lib`: text, tables and bar charts drawn as vectors) and CSV come from the same stored JSON, so every format shows the same numbers.
- **Archive:** every report, newest first, by template; versions of the same template and range are numbered.
- **Compare:** two reports of the same template side by side, with the change per number. "This month against last" generates the missing one if needed.
- **Scheduling:** `PlatformReportSchedule` (template, WEEKLY on Monday 07:00 IST or MONTHLY on the 1st 07:00 IST, filters, recipients chosen from console members). The tick generates the report into the archive, then emails each recipient that "a report is ready" with a link to `/console/reports/<id>`. The link needs console sign-in. **A report is never attached to an email**, and the email has no numbers.
- **Audit:** generation, view, PDF download, CSV download, schedule create, change and delete: each is a console action (audit row and event). Downloads need no typed reason (they're recorded either way); CSV exports of screens still ask for one (§12).
- **Suppression and canaries:** every report section goes through §11. The canary crawl renders every template as HTML, PDF (text extracted) and CSV.

## 20. New tables (all additive, no patient data)

| Table | Holds |
|---|---|
| `PlatformPasskey`, `PlatformWebAuthnChallenge` | §16.3 |
| `PlatformPendingAction` + `mode`, `passkeyCredentialId`, `ownerNotifiedAt`, `executedNotifiedAt` | §16.2 |
| `ConsoleUserPref` | per member: sidebar state, theme, favourites, recent items, the home layout, notification read marks |
| `PlatformReport`, `PlatformReportSchedule` | §19 |
| `PlatformJobRun` | tick history (numbers only) |
| `PlatformErrorGroup` | grouped, scrubbed errors |
| `RateLimitHit` | rate-limit hits per prefix per hour |
| `EngineeringRun`, `EngineeringGateResult`, `EngineeringPr` | §18.7 |
| `PlatformLead.expectedMonthlyValueMinor` | §18.8 |

Writes to the console's own tables are console actions, each with an audit row and its event. The operational writes (`PlatformJobRun`, `PlatformErrorGroup`, `RateLimitHit`, `PlatformWebAuthnChallenge`, `ConsoleUserPref`, the engineering imports) are named exemptions in `emitExemptions.ts`. They are telemetry about the system, not domain changes.

## 21. Gates (this section)

- **Single owner:** §16.4.
- **Metrics:** §18.10.
- **Reports:** `verify-postgres-console-reports`:
  - every template generates, renders as HTML, PDF and CSV, and shows "<5" for the 3-patient facility;
  - every generation and download is audited, with its event;
  - a scheduled report lands in the archive and its email has a sign-in link and no numbers.
- **Internals:**
  - the configuration view shows no secret value (a canary secret in the environment);
  - slow-query fingerprints carry no literal (canary literals in real queries);
  - the error explorer is scrubbed (a canary phone, email and name in a logged error).
- **Canary crawl:** C8 extended to every new route, report (HTML, PDF and CSV) and export.
- **Browser journeys** (`e2e/command-centre.spec.ts`):
  - home customisation;
  - the palette to a hospital;
  - a weekly report generated, downloaded and found in the archive;
  - a scheduled report's link needs sign-in;
  - single-owner passkey, code, wait and cancel;
  - hospital-operations drill-down;
  - a dead-letter event retried;
  - a viewer changes nothing;
  - every new screen at phone width.
- **Performance:** every console screen in perf:gate at 300 ms at perf-seed volume.

## 22. Decisions taken for you (command centre)

1. **Console 3 had no PR.** The branch existed but no pull request had been opened. With the owner's go-ahead, #34 was opened, CI passed on every check, and it was merged with a merge commit before this branch was cut.
2. **Single-owner mode is decided per request from live membership** (no other owner or admin with an authenticator), not stored as a setting. A pending single-owner action keeps its 1-hour clock if a second owner appears; that owner may approve it or cancel it.
3. **Three of today's dangerous kinds are not on the single-owner list** (`FACILITY_TIME_ZONE`, `ANNOUNCE_ALL`, `FLAG_ON_DANGEROUS`). In single-owner mode they run at once after a fresh authenticator code, as the brief's "everything else is instant" says. With two people they stay two-person.
4. **Gate C6 changed meaning.** It tested the old 24-hour single-owner wait, which the brief replaces. It now proves a single owner without a passkey is refused. The full passkey, code and 1-hour path is `verify-postgres-single-owner`. No assertion was weakened: the old behaviour no longer exists.
5. **Passkeys are for owners and admins** (the roles that request dangerous actions). Support members and viewers can't add keys, so "a viewer changes nothing" stays literally true.
6. **WebAuthn is verified with node's own crypto**, with a 60-line CBOR reader and no new dependency. Attestation is "none": the key's maker isn't checked, only that the key belongs to this site and that the user verified.
7. **ADMIN_HOST accepts a comma-separated list.** The browser journeys use `127.0.0.1` and `console.localhost`, because browsers refuse WebAuthn on an IP address.
8. **Durations use bands.** A day's median and 90th percentile can't be summed across days, so durations are stored as count, sum and a band breakdown. Screens show the average plus the median and p90 estimated from the bands.
9. **API route latency comes from Vercel's import** (when its token is set) and from CI's perf:gate measurements. Per-request timing in the app would mean a write on every request.
10. **UI preferences are not audited.** Layout, favourites, recent items, theme and notification reads are a member's own view of the console, not an action on the platform. Pinning a tile and saving a layout are recorded as `prefs.layout` in the audit log anyway, as an audit of deliberate choices; automatic recent-item tracking is not.
11. **Commit 8babea7 carries more than its message says.** The Console 3 session, still working in the same worktree, committed its phone-width fix on this branch. Its `git add -A` swept in this branch's uncommitted work (the migration, schema, design-system primitives, passkeys, WebAuthn and nav). Everything in it is intended. The history was left as it is rather than rewritten after it was pushed. Its CSS fix lives on in `ChartCard`.
12. **Checks ran on a second local Postgres.** Both sessions' checks shared `aarogya_verify`, so with the owner's approval this branch's checks ran on `aarogya-db-cc` (localhost:5433, database still named `aarogya_verify`, so `gateGuard` is unchanged).
13. **Loading skeletons on the command centre's own routes only.** A route-level `loading.tsx` streams the page. React then emits large tables out of order, and the Console 2/3 gates read the finished HTML. Those screens render whole, as before. The new screens (operations, patient platform, spine, internals, engineering, business, reports, notifications) stream behind a skeleton.
14. **Viewers open and download reports but don't generate them.** Generation adds a version to the archive, which is a change. Owners, admins and support generate; owners and admins schedule.
15. **Viewers may still arrange their own home.** Layout and favourites are a member's own view of the console (audited all the same).
16. **Bed occupancy and OT utilisation are suppressed by the people behind them.** 1–4 occupied beds or theatre cases show "<5", because an occupancy rate reveals how many inpatients there are.
17. **System counts aren't suppressed.** Outbox, consumers, tables, CI and costs are platform-operational numbers (§11), so the event explorer and internals show them as they are.
18. **The CI import is a token-gated route** (`POST /api/console/ci-import`, `CI_IMPORT_TOKEN`, 24+ characters, constant-time compare, off when unset). It is recorded in the console audit with no actor. Wiring CI to call it is a follow-up for the owner (it needs the console's public address and the secret in GitHub).
19. **Route latency and the restore drill depend on records.** Per-route p50/p95/p99 comes from perf:gate's JSON until the Vercel import is live. The last restore drill is a `RESTORE_DRILL` launch item the owner marks done; locally, the newest `dr:drill` report is shown.
