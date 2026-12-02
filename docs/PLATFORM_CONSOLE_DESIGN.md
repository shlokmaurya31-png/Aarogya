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
