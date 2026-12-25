# Backup and recovery

RAG Phase 8a. What is backed up, how it comes back, in what order, and how fast. The local drill (`npm run dr:drill`) proves the restore path end to end; the Supabase-specific steps are confirmed on staging the day it exists ([PHASE8_REAL_PROVIDER_PLAN.md](PHASE8_REAL_PROVIDER_PLAN.md)).

**Status: pending owner confirmation** for every Supabase plan feature and price named here. Plans and add-ons change; check the Supabase dashboard (Project → Database → Backups) before relying on a number.

## 1. Targets

| | Target | Why |
|---|---|---|
| **RPO** (data we may lose) | **≤ 5 minutes** with point-in-time recovery (PITR) on; ≤ 24 hours if only daily backups | A clinical record written and lost is a patient-safety problem; PITR is required before real data. |
| **RTO** (time to working again) | **≤ 4 hours** for a full database restore; ≤ 1 hour for a bad deploy (roll back the app, no restore) | A hospital falls back to paper and the ward tablets' offline mode in the meantime (offline packs last 1–12 hours per facility). |
| Storage objects | RPO ≤ 24 hours (nightly copy), see §3 | Supabase's database backups do not include Storage objects. |
| Keys | No loss, ever | A lost `MFA_ENCRYPTION_KEY` version cannot be recovered by any backup: see §4. |

Real data stays off until PITR is on and one restore has been rehearsed on staging ([PRE_LAUNCH_CHECKLIST.md](PRE_LAUNCH_CHECKLIST.md)).

## 2. The database (Supabase Postgres, Mumbai)

- **Daily backups**: included with the paid plans, kept for a number of days that depends on the plan. Restoring one replaces the whole project's database with that day's copy.
- **Point-in-time recovery** (an add-on): restore to any second within its retention window. Required for the RPO above. Pick a retention of at least 7 days.
- **What's in them**: every table, including `_prisma_migrations`, the audit and event tables, the RAG index (`RagChunk`, `RagEmbedding`) and the platform console's append-only audit log. Not the Storage objects (§3).
- **Logical copy for the drill and for leaving Supabase**: `pg_dump --format=custom --no-owner --no-privileges` over the direct (session) connection, never the transaction pooler.

### Restoring the database

1. **Stop writes.** Turn on maintenance mode in the console (Switches → Maintenance): sign-in is refused to everyone but the console's staff, and AI is paused. Sessions already open carry on until they idle out (30 minutes; ward tablets lock at 5). The console has no "sign everyone out"; if writes must stop at once, rotating `AUTH_SECRET` does it, at the cost described in [RUNBOOK.md](RUNBOOK.md) §5. Stop the cron caller (pg_cron's `cron/tick` job) so no background work runs against a half-restored database.
2. **Choose the point.** For PITR, the last second before the damage (from the audit log or the incident timeline). For a daily backup, the newest one before it.
3. **Restore in Supabase** (Database → Backups → Restore, or PITR). Supabase replaces the project's database in place; the connection strings don't change.
4. **Migrate.** `npm run staging:migrate` (or the production equivalent) with the release that was live: a backup from before a migration gets it now. `prisma migrate status` must say up to date.
5. **Check.** `npm run staging:check` (connectivity, pgvector placement, migrations, no stray platform accounts, no demo accounts). Then a read of the console's System health page.
6. **Storage** (§3), if objects were lost too.
7. **The RAG index**: if the restore point is older than the newest knowledge documents or records, the index catches up by itself (the re-embed tick); a full rebuild from the record is [RUNBOOK.md](RUNBOOK.md) §8.
8. **Reopen.** Maintenance mode off (two people); the cron caller back on. Ward tablets sync their queued records; any conflicts land in the charge nurse's queue as usual.
9. **Tell people.** The incident in the console (Incidents) records what was lost: the window between the restore point and the stop.

## 3. Storage (Supabase Storage, S3 API)

Six logical buckets (`src/lib/storage/types.ts`): `clinical-documents`, `verification`, `reports`, `patient-uploads`, `generated-pdf`, `knowledge-documents`. With `STORAGE_S3_BUCKET_PER_LOGICAL=true` each is its own Supabase bucket; otherwise they are prefixes in one.

- **Not covered by the database backups.** Supabase backs up the database, including Storage's own metadata tables, but not the objects themselves.
- **Nightly copy**: an S3-compatible sync of every bucket to a second, private bucket in another account and region the platform owns (`aws s3 sync` or `rclone sync` with the S3 keys of a read-only user on the source). Versioning on the destination so a deletion upstream is not copied over the only good copy.
- **Restoring**: copy back the objects the database refers to. Every stored object is addressed by its content hash (`<bucket>/<scope>/<sha16>-<name>`), so a restored object is verifiably the same file; a reference with no object is reported by the document gates and the console's health page.
- **Generated PDFs** can also be regenerated from the record; uploads and verification documents cannot.

## 4. Keys and secrets

No backup contains these. Each lives in the deployment's environment (Vercel project settings) and in the owners' password manager, nowhere else.

| Key | If lost | If leaked | Rotation |
|---|---|---|---|
| `AUTH_SECRET` | Every session ends; password-reset links stop working. Authenticators are unaffected (RAG Phase 8b), except any still on the legacy key until `mfa:rekey` moves them. | Sessions and reset links can be forged: rotate at once. | [RUNBOOK.md](RUNBOOK.md) §5: signs everyone out. |
| `MFA_ENCRYPTION_KEY_<n>` | Every authenticator sealed with that version stops working (those people re-enrol). | Authenticator secrets can be decrypted from a database copy: rotate and `mfa:rekey`. | [RUNBOOK.md](RUNBOOK.md) §5: add the new version, rekey, then remove the old. |
| `CRON_SECRET` | The tick stops (background work queues up; nothing is lost). | Anyone can trigger ticks (bounded, idempotent work). | Change it in Vercel and in pg_cron's job together. |
| `SCAN_SHARE_QR_SECRET` | Existing share QR codes stop verifying. | QR links can be forged. | New codes after rotation; old ones are refused. |
| `STORAGE_S3_*` | No uploads or downloads. | Bucket contents exposed. | New keys in Supabase; revoke the old. |
| `RAZORPAY_*` (per hospital, their own account) | That hospital's payments stop. | Their account: the hospital rotates. | In the hospital's Razorpay dashboard. |
| `RESEND_API_KEY` | Email stops (outbox rows wait). | Email can be sent as us. | New key, revoke the old. |
| `ANTHROPIC_API_KEY`, `VOYAGE_API_KEY` | The assistant falls back (degraded mode). | Spend on our account. | New key, revoke the old; budget alerts (MONITORING.md). |
| Database password | No app. | Everything: rotate at once. | Supabase → Database → reset; update `DATABASE_URL`/`DIRECT_URL`. |

## 5. Restore order (a full loss)

1. **Keys first**: from the password manager into a new Vercel environment. Without the `MFA_ENCRYPTION_KEY` versions in use, the authenticator apps are gone (§4).
2. **Database**: §2, to the chosen point.
3. **Migrations**: the live release's `prisma migrate deploy`.
   - **Erasures**: replay the deletion ledger before any traffic (§5a).
4. **Storage objects**: §3.
5. **App**: redeploy the live release on Vercel; maintenance mode still on.
6. **Checks**: `staging:check`; the console's System health; one synthetic sign-in per portal.
7. **Background work**: the cron caller on; the outbox drains (MONITORING.md: backlog).
8. **Reopen**: maintenance off; ward tablets sync.

## 5a. Erasures and restores (the deletion ledger)

Restoring a backup brings back the rows of accounts that were closed and erased after it was taken; the nightly storage copy (§3) can bring back their files too. Erasure must win over the restore:

1. **Before restoring**, from the live database (it still knows every erasure): `npm run erasure:export > erasure-ledger.json`. The file holds no personal data: per erasure a keyed reference (an HMAC of the internal id, keyed from `AUTH_SECRET`), the kind, the time and the object count; the replay finds each person again by computing the same reference. If the live database is gone, use the most recent export: export it after every erasure batch and keep it outside the database (pre-launch item 42).
2. Restore the database (and storage, if needed).
3. **Before the restored database serves traffic**: `npm run erasure:replay erasure-ledger.json`. Every person in the ledger who is back un-erased is closed and purged again now (their stored objects are queued for deletion and deleted, with retries and an alert if the store refuses them); the run is audited (`person.erasure.replayed`).
4. Check: run the replay a second time; it reports `replayed: 0` (everyone in the export is already erased). The gate `verify-postgres-erasure-restore` does this whole sequence against a real `pg_dump`/`pg_restore` on every run.

Stored objects an erasure removes are never dropped silently: they wait in `PendingObjectDeletion` until the store confirms, retried by the tick (1, 2, 4 … minutes, at most a day), and the fifth failure raises an audited alert (`storage.deletionFailing`).

## 6. The local drill

`npm run dr:drill` (local only; it replaces `aarogya_verify` and needs the task's consent):

1. `pg_dump` of `aarogya_verify` (custom format).
2. Restore into a brand-new database; every table's row count compared with the source.
3. The restored copy becomes `aarogya_verify` (the original is kept until the drill passes).
4. `prisma migrate deploy` and `migrate status`.
5. Five gates against the restored database: enterprise tenancy, the AI switch, consent revocation, and the clinical-record and access/identity events.

It writes `.verify-report/dr/drill-<time>.md` with each step's time.

**Latest (2026-12-02), on the perf seed** (one year of a 200-bed hospital): 351 tables, 2,904,417 rows, a 252 MB dump. Dump 30.0 s, restore 42.9 s, migrate 2.2 s, gates 4.6 s (91 checks, all passing): **1 min 22 s** in all, every table's row count identical. A production restore through Supabase adds its own time; the 4-hour RTO leaves room for that and for the checks in §2.

## 7. Migration testing

`npm run migrations:test` (local scratch databases only):

- every migration applies to an **empty** database, and the result has no drift from `schema.prisma`;
- for each **release point** (the git tags, and the last release on `main`), the database is built **and seeded by that release's own code**, then today's migrations apply on top: up to date, no drift, every seeded row still there;
- it regenerates [MIGRATION_ROLLBACK.md](MIGRATION_ROLLBACK.md): per migration, whether it can be reversed by SQL, and the SQL that would.

Rolling a migration back is a last resort; the release is rolled back first, and a restore is the normal path.
