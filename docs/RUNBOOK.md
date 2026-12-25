# Runbook

RAG Phase 8a. How to deploy, roll back, handle an incident, rotate keys, check the system each day, and use the kill switches. Written for whoever is on call; the platform console (`/console`, on the admin host only) is where most of it happens.

Related: [BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md) (restores), [MONITORING.md](MONITORING.md) (what pages you), [PLATFORM_CONSOLE_DESIGN.md](PLATFORM_CONSOLE_DESIGN.md) (the console's rules), [STAGING_SUPABASE.md](STAGING_SUPABASE.md).

## 1. Rules that always apply

- Every dangerous console action needs a fresh authenticator code, and a second person (or the 24-hour wait with notice) where the design says so. Nobody works around this in an incident; the AI kill switch and maintenance mode are deliberately one-person and immediate.
- No patient data in tickets, chat or logs. Refer to a person by their record's id, never by name or number.
- `main` changes only through a merged pull request. No hotfix is pushed to `main` directly.
- The real-data switch and the per-provider PHI flags stay off until the pre-launch checklist says otherwise.

## 2. Deploy

1. The pull request is green in CI (Test & Build, Browser smoke, Integrity gates, Scale gates, Migration drift, Lint) and approved.
2. **Migrations first**, if the release has any. Every migration is additive, so the old app keeps working on the new schema:
   `npm run staging:migrate` (staging) or `prisma migrate deploy` with the production direct URL, from the release's commit. `prisma migrate status` must then say up to date.
3. **Merge**; Vercel deploys `main` to production. Watch the deployment finish in Vercel.
4. **Check** (5 minutes): the console's System health page (outbox backlog and its oldest waiting event, dead letters, lanes); Vercel's observability for error rate and latency; one synthetic sign-in on the hospital portal and the patient portal.
5. Record the release in the console (Incidents → note, or the release log) with the commit.

The first deploy to a new environment has its own steps, in order: §14.

## 3. Roll back

**The app** (most problems): Vercel → Deployments → the previous production deployment → Promote (instant rollback). Because migrations are additive, the previous app runs on the newer schema.

**A migration** (rare): don't reverse it by hand first. Roll the app back, then decide with [MIGRATION_ROLLBACK.md](MIGRATION_ROLLBACK.md): most additive migrations can be left in place; a reversible one can be undone with its listed SQL once nothing uses it; anything else is a restore ([BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md) §2).

**A bad data change**: point-in-time restore. Never "fix" clinical rows with ad-hoc SQL; corrections go through the app, so they are audited and emitted as events.

## 4. Incident response (with the console)

1. **Open an incident** in the console (Incidents → New): what's seen, when it started, severity. It timestamps every step and is the record afterwards.
2. **Contain**, with the narrowest switch that works:
   - AI giving wrong or unsafe answers, a suspected AI leak, or a provider misbehaving: **Switches → Pause AI**. Immediate, one person, on the next request. Every AI path refuses; the record and everything else keep working.
   - A data leak or abuse through an account: lock it from the console (a hospital admin: People → Lock; a patient: Patient accounts → Lock), which ends its sessions at once. Other staff accounts are locked or removed by their hospital's admin. A whole hospital: suspend the organisation (Hospitals; a dangerous, two-person action).
   - Wider damage, or a restore coming: **maintenance mode** (Switches): sign-in refused to all but console staff, AI paused.
   - An integration sending bad data: disable it from the hospital's integration screen (disabling needs no authenticator code: the fail-safe direction is never obstructed).
3. **Investigate** with the console's Security page (failed sign-ins, lockouts, console audit) and System health. The audit logs are append-only; nobody can edit them, including you.
4. **Recover**: roll back (§3), or restore. Resuming AI is two-person: a second owner approves.
5. **Tell**: hospitals affected (their admin), and if personal data was involved, the data-protection officer, for the DPDP Act notification duties. Notify within the time the law and our contracts set; the incident record holds the timeline. The deadlines, who to tell and templates for each are in docs/BREACH_RESPONSE.md (CERT-In within 6 hours).
6. **Close** with a short write-up in the incident: cause, what was lost or exposed, what changes.

## 5. Key rotation

General: add the new value in Vercel (Production and Preview), redeploy, confirm, then revoke the old one at its provider. Every key, its effect if lost or leaked, and where it lives: [BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md) §4.

### `AUTH_SECRET`

`AUTH_SECRET` is version 0 of the signing keys (next section): rotate by adding a version rather than changing it. Changing it in place signs every user out and invalidates outstanding reset links. **It no longer touches authenticators** (RAG Phase 8b): their secrets are encrypted under their own key, `MFA_ENCRYPTION_KEY_<n>` (`src/lib/auth/mfaKeys.ts`). Rotate it when it may have leaked, or on a schedule.

Before the first rotation after Phase 8b is deployed, move any authenticator still on the legacy `AUTH_SECRET`-derived key: `npm run mfa:rekey` (with the old `AUTH_SECRET` still set) until it reports `remaining 0`. Until then, those accounts' authenticators depend on `AUTH_SECRET`.

### Signing keys, versioned (security wave 2): sessions, password resets, linking codes, download links

Sessions, password-reset links and patient-linking codes are signed with the `SIGNING_KEY_<n>` family; download links with the `STORAGE_SIGNING_KEY_<n>` family. Version 0 is `AUTH_SECRET` (and `STORAGE_SIGNING_KEY` for download links) as before. Each purpose derives its own key from the version's root (HKDF), and every token names the version it was signed with. To rotate without signing anyone out:

1. **Check what's in use:** `npm run keys:rotate:check` (current version per purpose, any window, live sessions by version; prints no key material).
2. **Add the new root:** generate 32 random bytes (`openssl rand -base64 32`) and add `SIGNING_KEY_<n+1>` (and/or `STORAGE_SIGNING_KEY_<n+1>`) in the password manager and Vercel, beside the current one.
3. **Switch, keeping the old one accepted:** set `SIGNING_KEY_VERSION=<n+1>`, `SIGNING_KEY_PREVIOUS_VERSION=<n>` and `SIGNING_KEY_PREVIOUS_UNTIL=<now + 13 hours>` (sessions last at most 12 hours; reset links 30 minutes; linking codes 10 minutes; download links at most 15 minutes). For download links set `STORAGE_SIGNING_KEY_VERSION` and `STORAGE_SIGNING_KEY_PREVIOUS_VERSION` the same way. Deploy: new tokens use the new version; old ones still verify.
4. **After the window:** `npm run keys:rotate:check` shows no live session on the old version (or only orphaned ones, which no longer verify). Remove `SIGNING_KEY_PREVIOUS_*` and the old root, and deploy.
5. **In an emergency** (a leaked key): skip the window. Switch to the new version with no `SIGNING_KEY_PREVIOUS_VERSION` and deploy: every session, reset link and linking code made with the old key stops working at once.

### `MFA_ENCRYPTION_KEY` (authenticator secrets)

1. Generate a new 32-byte key (`openssl rand -base64 32`) and add it as `MFA_ENCRYPTION_KEY_<n+1>` beside the current one, in the password manager and in Vercel. Deploy: nothing changes yet.
2. Set `MFA_ENCRYPTION_KEY_VERSION=<n+1>` and deploy: new enrolments use the new key; existing ones still open with the version on their row.
3. `npm run mfa:rekey -- --dry-run` (counts only), then `npm run mfa:rekey` against production's direct URL. It works in batches with a compare-and-set per row; if it's interrupted, run it again and it carries on. Repeat until it prints `remaining … 0`.
4. Only then remove `MFA_ENCRYPTION_KEY_<n>` and deploy.

Losing a version's key while rows still use it loses those authenticators (the people re-enrol). A production deployment refuses to start without its current key.

### Field encryption bound to its row (security wave 2)

Encrypted fields (AI question and answer text, insurance card numbers, authenticator secrets) are sealed with their table, column and row id as associated data, so a value copied to another row won't open. Values written before this change are in the older, unbound format and still read. Once, after deploying:

1. `npm run crypto:rebind -- --dry-run` against production's direct URL: how many values are still unbound, per field.
2. `npm run crypto:rebind` (batches of 200, compare-and-set per row; run it again after any stop: it picks up the rest). It reports `failed` for any value whose key isn't configured: fix the key, then run again.
3. `npm run crypto:rebind:check` exits 0 only when none remain. Then set `FIELD_AAD_REQUIRED=1` and deploy: an unbound value is refused from then on.

### Others

- `CRON_SECRET`: update in Vercel and in pg_cron's `cron/tick` job in the same change.
- Database password: Supabase → Database → Reset password; update `DATABASE_URL` and `DIRECT_URL`; redeploy.
- `STORAGE_S3_*`: create new S3 keys in Supabase, deploy, revoke the old.
- Provider keys (`ANTHROPIC_API_KEY`, `VOYAGE_API_KEY`, `RESEND_API_KEY`): new key, deploy, revoke the old.
- A hospital's `RAZORPAY_*` keys are theirs; they rotate them in their Razorpay dashboard and update them on their payments screen.

## 6. On-call checks

**Daily** (10 minutes, console):

- Console System health: outbox backlog and the oldest waiting event, dead letters, lanes, database size; Vercel: error rate and p95 latency. Anything past its alert line (MONITORING.md) is an incident.
- Security: failed sign-ins and lockouts since yesterday; any console lockout.
- Approvals: pending two-person and 24-hour actions; nothing waits unexplained.
- The red "demo account present" alert must not show on staging or production.
- AI: spend against budget; refusals and degraded-mode answers.

**Weekly**:

- The newest backup and PITR window in Supabase are where they should be; the nightly Storage copy ran.
- `npm audit` findings and the waivers in `security/audit-waivers.json` (each has an owner and a review date).
- Authenticator enrolment: who in a required role is still in their 14-day window.

**Monthly**: a restore rehearsal on staging (BACKUP_AND_RECOVERY.md); review console membership (remove leavers).

## 7. Kill switches

| Switch | Where | Who | Effect | Undo |
|---|---|---|---|---|
| Pause AI | Console → Switches | One console member, immediately | Every AI path refuses on the next request; record and app keep working | Resume: two people |
| Maintenance mode | Console → Switches | Console owner or admin | Sign-in refused to all but console staff; AI paused; open sessions continue | Off from Switches (audited) |
| Real-data switch | Console → Switches **and** `AI_REAL_DATA_ENABLED` | Two people, plus the deploy | Off: AI sees synthetic data only | Stays off until launch |
| PHI per provider | Console → Switches **and** `AI_PHI_ALLOWED_<PROVIDER>` | Two people, plus the deploy | Off: that provider never receives patient data | Stays off |
| AI for one facility | Hospital portal → AI usage, or Console → Hospitals → AI per facility | The hospital admin, or a console admin | Off at once: staff AI that needs a model is refused there; answers that need none still work. Audited, with an event | On again only while the platform-wide AI switch is on |
| An integration | Hospital portal → Integrations → Disable | Hospital admin | Stops that exchange; no authenticator code needed | Enable: a fresh authenticator code |
| A hospital admin's or patient's account | Console → People / Patient accounts → Lock | Console admin | Sign-in refused, sessions end; any ward-tablet offline unlock ends at next sync | Unlock: console |
| A ward tablet | Hospital portal → Ward devices → Revoke | Hospital admin | The tablet can't sync; its offline unlock ends at next sync | Register again |

## 8. RAG operations

- **Provider outage** (Anthropic, Voyage): the gateway falls back to degraded mode on its own; the console's AI page shows it. If answers look wrong rather than absent, pause AI (§7).
- **Dead letters** (failed events): the console's System health counts them; the hospital's enterprise events screen lists each with its consumer and error, and retries or replays it (audited) once the consumer is fixed. Never delete one by hand.
- **A failed knowledge ingestion**: the document shows FAILED with its reason in the hospital's knowledge screen; fix the file (or the OCR pack) and upload a new version.
- **Re-embed** (a new embedding model): `verify-postgres-rag-reembed` describes the path; the re-embed tick moves the index to the new space in the background, and retrieval keeps using the old one until the new one is complete.
- **Index rebuild from the record**: drop the index rows for a facility (or all), and the re-embed tick rebuilds them from the record and the stored knowledge files. Time it; the drill's number is the planning figure.
- **A suspected leak through AI**: pause AI at once (§7), open an incident, keep the AI interaction rows (they hold the sources used, not the text, past their retention).
- **Turning the assistant off for one facility**: the per-facility AI switch (§7): the hospital's admin (AI usage screen) or a console admin (Hospitals → AI per facility).

## 9. Vercel import for the console (deploys, errors, latency)

The console's Infrastructure screen imports Vercel's deploy history and hourly error and p95 latency figures on the hourly rollup job, **only when a read-only token is set**; until then it shows "pending: no Vercel token".

1. In Vercel → Account Settings → Tokens, create a token **scoped to the team that owns the project, read-only** (no deploy or write scopes), with an expiry. Never paste it into chat, a ticket or a log.
2. Set it in the deployment's environment (Vercel project settings, Production), not in the repository: `VERCEL_TOKEN`, `VERCEL_PROJECT_ID` (Project → Settings → General), and `VERCEL_TEAM_ID` for a team project. For a local check, `.env.local` (gitignored).
3. Deploy. The next hourly rollup imports the last 50 deploys and the last hour's errors and p95. The token is never stored, logged or shown; a failed import is logged by kind only.
4. The errors/latency endpoint (`VERCEL_OBSERVABILITY_PATH`, default `/v1/observability/summary`) was built against a mock; confirm it on the first real run, and set the variable if Vercel's path differs.
5. Rotate the token like any other key (§5): create the new one, deploy, revoke the old.

## 10. The client address (rate limits, audit)

Rate limits and audit rows use the client's address, which the app trusts only from where the platform says it comes from (`src/lib/auth/rateLimit.ts` `clientIp`):

- **On Vercel** (`VERCEL=1`, set by Vercel): Vercel's own `x-vercel-forwarded-for` header, which its edge sets and a client can't. Nothing to configure.
- **Behind proxies we run** (a load balancer, a tunnel): set `TRUSTED_PROXY_HOPS` to the number of proxies in front of the app. The address is the `X-Forwarded-For` entry that many hops from the right, so anything a client puts in the header itself is ignored. Set it exactly: too high trusts a client-typed value, too low shares one proxy's address across everyone.
- **Neither**: every request counts as `unknown`, one shared bucket. Limits stay strict (they can't be dodged by typing an address), but everyone shares them, so set one of the two above before real traffic.

Local production-mode servers (gates, e2e, ZAP) run with `TRUSTED_PROXY_HOPS=1`, so tests can give each simulated client its own address.

## 11. The app's database role (no DDL rights)

The running app should connect as a role that can read and write rows but can't change the schema, so a compromised app, or an injected query, can't drop the audit trail's append-only triggers or alter tables. The migration `20261208150000_app_role_without_ddl` creates `aarogya_app` (no login yet): data access to every table, sequence and function in `public`, and default privileges for future tables, but no `CREATE` on the schema and no ownership.

When staging exists:

1. Give the role a login and a strong password (from the secret store, never in the repository): `ALTER ROLE aarogya_app LOGIN PASSWORD '…';`
2. Point `DATABASE_URL` (the app's runtime connection) at `aarogya_app`. Keep `DIRECT_URL` (migrations) on the owner role: only migrations change the schema.
3. Check: as `aarogya_app`, `CREATE TABLE x (id int)` is refused, and `UPDATE "AuditEvent" …` is refused by its trigger.

The append-only tables (`AuditEvent`, `PersonAccessLogEntry`, `RecordAccessLog`, `PlatformAuditLog`) refuse updates, deletes and truncation for every role, the owner included, with two narrow exceptions written into their triggers: a deleted user, facility, patient or organisation clears its link (`ON DELETE SET NULL`), and an account closure's erasure (which keeps an `AccessHistoryTombstone`) removes that person's access history. A store outside the database (write-once, hash-chained) is the remaining step, tracked in the pre-launch checklist.

## 12. Passkeys and security keys (console owners and admins)

Single-owner mode (PLATFORM_CONSOLE_DESIGN.md §16) needs a passkey or hardware security key, a fresh authenticator code and a 1-hour wait for its dangerous actions.

- **Enrol at least two keys** (Settings → Security keys): one you carry, one kept safe (a hardware key in the office safe, or a passkey in a second password manager). Adding a key needs a fresh authenticator code.
- **A key is lost or stolen:** from a session on another key's device, Settings → Security keys → Revoke (with an authenticator code). Then check Approvals for anything pending that you didn't request, and cancel it.
- **Every key is lost, but you have your authenticator:** sign in (password and authenticator), add a new key (authenticator code). An attacker with only your password can't do this. An attacker with your authenticator too still faces the 1-hour wait and the emails, so watch your inbox and Approvals.
- **Every key and the authenticator are lost** (single owner): there is no web route. Two company directors reset the account at the database: revoke the passkeys (`UPDATE "PlatformPasskey" SET "revokedAt" = now() WHERE "userId" = …`) and clear the authenticator so the owner re-enrols at next sign-in. Record it as an incident, with both names.
- **An email says an action ran or was requested and it wasn't you:** sign in, cancel anything pending in Approvals, revoke your keys, rotate your password and authenticator, and open an incident.
- **With two or more owners or admins** the two-person rule applies, and a second owner can revoke the lost member's keys by removing and re-adding the member.

## 13. Command centre imports and reports

- **GitHub (CI runs, open PRs):** create a fine-grained token with read-only access to Actions and Pull requests on this repository, with an expiry. Set `GITHUB_TOKEN` and `GITHUB_REPOSITORY=owner/repo` in the deployment's environment (never the repository). The hourly job imports them. Until then the Engineering screen says "pending: no GitHub token".
- **Gate history:** set `CI_IMPORT_TOKEN` (24+ random characters, `openssl rand -base64 32`) in the deployment and as a GitHub Actions secret. CI posts each verify:all run to `https://<ADMIN_HOST>/api/console/ci-import` with `Authorization: Bearer <token>`. Locally, `npm run console:ci-import` imports `.verify-report/runs`.
- **Scheduled reports** run on the hourly job. Recipients get "your report is ready" with a console link (sign-in required). A report is never attached. To stop one: Reports → Schedules → Stop.
- **Restore drills:** after each drill, add or mark done a "Restore drills" item under Launch readiness, with the evidence link. Compliance shows the newest.
- **Error explorer:** errors are grouped by place and class, with a fingerprint of the scrubbed message (never the message). A growing group is a bug to chase with the logs by time and route.

## 14. First deploy to staging

Once, when the Supabase staging project (Mumbai) and its Vercel environment are first set up. Do the steps **in this order**; each assumes the ones before it. Tick each one in the deploy record with the date and who did it. Synthetic data only: the real-data switch stays off throughout. Run the commands from a trusted machine on the commit being deployed, on Node 24 (`.nvmrc`; `nvm use`).

1. **Lock the Supabase dashboard down** (pre-launch item 41; [STAGING_SUPABASE.md](STAGING_SUPABASE.md) §1):
   - Project Settings → Data API: **off**, or `public` removed from Exposed schemas; no other exposed schemas;
   - `anon` and `authenticated` hold nothing on `public` (the migration `20261208160000_lock_public_api_roles_rls` revokes them; step 3 applies it on a fresh project);
   - no unused auth providers enabled, network restrictions on the database, point-in-time recovery on;
   - `npm run staging:check` passes (it fails if `anon` or `authenticated` can read any table or a table lacks row-level security, or on any demo account or platform account not made by `platform:bootstrap-owner`). On a fresh project, run it again after step 3 and don't continue until it passes.
   - Record the date and each setting under pre-launch item 41.

2. **Set every required secret and setting** in the password manager and in the Vercel environment that is staging (never in the repository, chat, a ticket or a log). Names only here; generate each key with `openssl rand -base64 32`. [BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md) §4 says what each one's loss or leak means.
   - Database: `DATABASE_URL` (transaction pooler, `?pgbouncer=true`; the `aarogya_app` role once it has a login, §11), `DIRECT_URL` (session pooler; migrations only).
   - Storage (Supabase S3): `STORAGE_S3_ENDPOINT`, `STORAGE_S3_REGION`, `STORAGE_S3_ACCESS_KEY_ID`, `STORAGE_S3_SECRET_ACCESS_KEY`, `STORAGE_S3_FORCE_PATH_STYLE`, `STORAGE_S3_BUCKET_PER_LOGICAL`, `STORAGE_S3_CHECKSUMS`.
   - Hosts: `APP_BASE_URL` (the public URL) and `ADMIN_HOST` (the console's host; also the passkeys' relying party, so set it before step 7).
   - Sign-in and signing: `AUTH_SECRET` (signing keys version 0), `STORAGE_SIGNING_KEY` (download links), `SCAN_SHARE_QR_SECRET`. `SIGNING_KEY_<n>` and `SIGNING_KEY_VERSION` only at the first rotation (§5).
   - Encryption at rest: `MFA_ENCRYPTION_KEY_1` with `MFA_ENCRYPTION_KEY_VERSION=1`; `AI_TEXT_KEY_1` with `AI_TEXT_KEY_VERSION=1`; `INSURANCE_CARD_KEY_1` with `INSURANCE_CARD_KEY_VERSION=1`.
   - Background tick: `CRON_SECRET` (the same value in pg_cron's `cron/tick` job, STAGING_SUPABASE.md §6).
   - Email: `EMAIL_PROVIDER`, `EMAIL_FROM`, `RESEND_API_KEY` (`outbox` is refused on Vercel). SMS: `SMS_PROVIDER` and `MSG91_AUTH_KEY` when SMS is wired (unset, nothing is sent).
   - Console imports (optional; screens say "pending" without them): `VERCEL_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID` (§9); `GITHUB_TOKEN`, `GITHUB_REPOSITORY`, `CI_IMPORT_TOKEN` (§13).
   - AI keys come at step 10: `ANTHROPIC_API_KEY`, `VOYAGE_API_KEY`.
   - Must stay **off or unset**: `AI_REAL_DATA_ENABLED`, `AI_PHI_ALLOWED_ANTHROPIC`, `AI_PHI_ALLOWED_VOYAGE`, `ENABLE_DEV_VERIFICATION`, `BILLING_TEST_PROVIDERS`. Leave `FIELD_AAD_REQUIRED` unset until step 4.

3. **Migrations:** `npm run staging:migrate` (never from the Vercel build), then `prisma migrate status` must say up to date, and `npm run staging:check` passes (step 1). Then `npm run storage:init -- --staging` for the buckets (STAGING_SUPABASE.md §4). Deploy the app.

4. **Bind encrypted fields to their rows** (§5, "Field encryption bound to its row"), with staging's `DIRECT_URL` and the deployment's keys loaded in the shell, never printed: `npm run crypto:rebind -- --dry-run`, then `npm run crypto:rebind` (again after any stop, and after fixing a key it reports `failed` for), then `npm run crypto:rebind:check`, which must exit 0. Only then set `FIELD_AAD_REQUIRED=1` in Vercel and redeploy.

5. **Outbound hosts:** for each integration whose sandbox host isn't on the built-in list (`src/lib/net/outbound.ts`), set `OUTBOUND_ALLOW_<INTEGRATION>` to its hosts, comma-separated (`host` or `*.suffix`): `OUTBOUND_ALLOW_ABDM`, `OUTBOUND_ALLOW_NHCX`, `OUTBOUND_ALLOW_RAZORPAY`, `OUTBOUND_ALLOW_VERCEL`, `OUTBOUND_ALLOW_GITHUB`, `OUTBOUND_ALLOW_VOYAGE`, `OUTBOUND_ALLOW_RESEND`. Public hosts only: an internal address is refused whatever the list says. Redeploy.

6. **Create the first platform owner**, from the trusted machine against staging (the password on standard input, never an argument or the shell history):
   `npm run platform:bootstrap-owner -- --email <owner's work address> --name "<name>"`
   It refuses if an owner exists. `npm run staging:check` must still pass afterwards (no demo accounts, no other platform accounts).

7. **Enrol the owner's second factors**, at the first sign-in on `ADMIN_HOST`: the authenticator app (required before the first session), then two passkeys or security keys under Settings → Security keys, one carried and one kept safe (§12). Save the recovery codes in the password manager.

8. **Schedule the erasure ledger export** (pre-launch item 42; BACKUP_AND_RECOVERY.md §5a): `npm run erasure:export` against staging after each erasure batch (at least daily), from a scheduled job on a trusted machine or CI, written to storage outside Supabase. Confirm one export exists there and record the schedule under item 42.

9. **Rehearse a restore on staging** (pre-launch item 33; BACKUP_AND_RECOVERY.md §2 and §5a): take the erasure export, restore to a point in time into a new project or database, replay the erasures (`npm run erasure:replay <file>`, then again to see `replayed: 0`), check sign-in and one record, and time it against the RTO. Add the evidence under Launch readiness → Restore drills in the console (§13).

10. **Real-provider runs, once AI keys exist** ([PHASE8_REAL_PROVIDER_PLAN.md](PHASE8_REAL_PROVIDER_PLAN.md)): with an Anthropic key with credit and a Voyage key set (provider spending limits first) and the real-data switch still off, `REAL_PROVIDER_CONFIRM=yes npm run phase8:real`. It stops at the first step that doesn't pass; record the report in the PR and under pre-launch item 36.
