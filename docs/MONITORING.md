# Monitoring

RAG Phase 8a. What to alert on, the line for each, where the number comes from today, and who is paged. The response to each alert is in [RUNBOOK.md](RUNBOOK.md).

No new services: the numbers come from the app's own tables (shown in the console's System health and Security pages), Vercel's observability, and Supabase's reports. **Paging is not wired yet**: the "where it pages" column is the plan for staging (a Vercel alert, or a Supabase scheduled query that emails). Until then, the daily on-call check (RUNBOOK.md §6) reads these pages.

## Alerts

| Signal | Warn | Page | Source today | Why |
|---|---|---|---|---|
| **Outbox backlog**: events waiting (`DomainEventOutbox` PENDING + RETRY) | > 1,000 | > 10,000 | Console → System health (outbox by status, per lane) | Notifications, projections and billing follow events; a backlog means they lag. |
| **Oldest waiting event** (consumer lag) | > 5 min (live lane) / > 30 min (bulk lane) | > 15 min live / > 2 h bulk | Console → System health (`oldestWaitingSeconds`, lanes) | The tick has stopped (cron caller, `CRON_SECRET`) or a consumer is stuck. |
| **Dead letters**: events that failed every retry | ≥ 1 new | ≥ 10 in an hour | Console → System health (last 50); the hospital's enterprise events screen | Each is a reaction that didn't happen. |
| **Error rate**: 5xx share of requests | > 1% over 5 min | > 5% over 5 min | Vercel → Observability | A bad deploy, the database, or a provider. |
| **Latency**: p95 per route | > the route's perf:gate budget for 10 min | > 2× budget for 10 min | Vercel → Observability; `perf:gate` budgets (`.perf-report/latest.md`, shown in System health) | Same budgets as CI, so a regression in production reads like one in a PR. |
| **AI spend**: tokens and estimated cost per day | > 80% of the month's budget pro-rata | > 100% | `AiInteraction` accounting (console AI page); provider dashboards' own budget alerts | Runaway usage, a loop, or abuse. Set a hard limit at each provider too. |
| **AI budgets hit**: per-facility and per-person daily token budgets | rising share of refusals | — | `AiInteraction` refusals (console AI page) | Either real demand (raise the budget) or abuse. |
| **Failed console sign-ins and lockouts** | ≥ 5 in an hour | any lockout | Console → Security (`platform.console.signInFailed`, `platform.console.locked`, 7 days) | The console is the most privileged surface. |
| **Failed authenticator codes** | ≥ 20 in an hour | ≥ 100 in an hour | Console → Security (`security.mfa.failed`) | Someone has passwords and is guessing codes. |
| **Failed password sign-ins** (app, console, ward tablets) | ≥ 5 per account or ≥ 20 per address in 15 min (shown as an alert) | the same, sustained over an hour | Console → Security (`FailedSignIn`: surface, reason, account if known, address, user agent; never the password; kept 90 days) | Password guessing or credential stuffing. Decision 2b (RAG Phase 8b). |
| **Database size and connections** | > 70% of plan | > 85% | Console → System health (`databaseBytes`); Supabase → Reports | Plan limits; the pooler's connection cap. |
| **Backups** | newest daily backup > 26 h old; PITR off | PITR off on production | Supabase → Database → Backups | RPO ([BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md)). |
| **Storage copy** | nightly copy didn't run | two nights missed | The sync job's own log | Storage isn't in the database backups. |
| **Demo accounts** | — | any on staging or production | Console's red "demo account present" alert; `staging:check` | Well-known passwords (decision 3a). |
| **Switches** | AI paused > 1 h; maintenance on > 30 min | real-data or a PHI flag turned on | Console → Switches (audited) | A switch left on is an outage; real data on is a launch decision. |

## What is never alerted on

Patient data. Alerts carry counts, ids and event types; never a name, number, diagnosis or the text of an AI question.

## Checks in CI that stand in for monitors

- `perf:gate` and `perf:mobile`: the latency budgets.
- `verify:all`: the event coverage (every write emits, or is a named exemption), the leak canaries, the tenancy sweep.
- `npm audit` with `security/audit-waivers.json`: dependency advisories.
- The OWASP ZAP baseline ([SECURITY_TESTING.md](SECURITY_TESTING.md)): headers and passive findings.
