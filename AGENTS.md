<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Standing rules for every session

Read this section before doing anything else. It replaces repeating these rules in each prompt.

### Hard rules (no exceptions)

- Never push to main directly; merge only with explicit approval in the session's prompt.
- Never print secrets; never commit `.env` files; never put security-audit details in commits, PRs or the repo (the repo may be public).
- Migrations are additive and refuse rather than guess; new tables get row-level security.
- Never weaken an assertion to make a check pass.
- Real-data switch OFF; synthetic data only; never store a full Aadhaar number.
- Payments go only to the provider's own gateway account, never through Aarogya.
- AI never writes to the record.
- Destructive database commands only against `aarogya_verify` on localhost (the existing guard).

### Rules with reasons

- **Every state change emits its catalogued event in the same transaction.** The outbox is how every other part of the system finds out, and a missed event silently breaks a workflow.
- **Person-level reads go through the access resolver, with filters inside SQL.** Filtering after the fetch has leaked data before.
- **Every clinical read is logged with `recordStaffAccess`.** Patients can see who looked, and insider snooping must be detectable.
- **Raw SQL only with bound parameters; outbound calls only through the outbound-address helper; field encryption bound to its row; MFA for record readers; database-backed rate limits.** Each closes a real audit finding.
- **No patient data in logs, errors or console responses; the platform console shows aggregates only, with "<5" suppression.** Logs and dashboards are the usual leak paths.
- **Every new surface in all 11 app languages** (Urdu right to left; machine translations marked pending native review), **axe clean, within the perf:gate and perf:mobile budgets, phone first.** The users are on cheap Android phones, in many languages.
- **Simplicity is measured in a user's actions (taps, typed fields, screens), not in machine time.** A busy doctor's patience is the real budget.
- **One session at a time on this machine; a second session needs its own clone and database.** Concurrent sessions have overwritten each other's branches and test databases.

### Process

- After each commit: `npm test` + lint + the area's gates, then push.
- Every 3 commits and before each PR: verify:all + build + e2e + perf:gate + perf:mobile. Before each PR, also verify:isolated and eval:rag.
- Run `perf:seed` after verify:all and before perf:gate.
- Speed mode: run to the end. Stop only for:
  - a failing check you can't fix without weakening an assertion;
  - a migration that would destroy or guess at data;
  - missing secrets;
  - real patient data;
  - an unapproved action on main.
- Record decisions under "Decisions taken for you" in the PR.
- Near a usage limit: push, write the report so far and what's left into the PR description, and stop cleanly.
