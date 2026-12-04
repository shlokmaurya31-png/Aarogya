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
| PLATFORM_SUPPORT | everything | support actions (patient account lock, unlock, resend verification, closure cancel or confirm; doctor verification decisions) | no | no |
| PLATFORM_VIEWER | everything | nothing | no | no |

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
