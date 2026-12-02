# Phase 8: what runs the day keys and staging exist

RAG Phase 8a. Everything in Phase 8 that needs no real provider keys and no staging is done (Phase 8a's pull request). This is the rest, **in order**, so the day an Anthropic key with credit, a `VOYAGE_API_KEY` and `.env.staging.local` exist, nobody has to work out what comes first.

**Preconditions, all of them:**

- An Anthropic key with credit, and a Voyage key, in the environment of the machine that runs these (never committed, never printed). Provider-side spending limits set first.
- `.env.staging.local` with the staging Supabase URLs (Mumbai), and staging migrated (`npm run staging:migrate`) and checked (`npm run staging:check`: no stray platform accounts, no demo accounts).
- Synthetic data only, throughout. `AI_REAL_DATA_ENABLED` and every `AI_PHI_ALLOWED_<PROVIDER>` stay **off**: these runs send the synthetic evaluation set to the providers, and nothing else.
- The real-data switch is not part of this plan. It is decided afterwards, against [PRE_LAUNCH_CHECKLIST.md](PRE_LAUNCH_CHECKLIST.md).

## 1. The provider contract test against the real API

**What:** every request shape the app sends (each mode × each model the configuration can choose), sent once to the real Anthropic API with a synthetic prompt; each must be accepted (no 400), and the response must parse with the app's own schema checks. The same for Voyage's embedding and rerank calls.

**Why first:** the offline contract (`src/lib/ai/claudeContract.test.ts`, built from Anthropic's documentation on 2026-11-24) is only as good as that reading. If the real API refuses a shape, every later step would measure failures.

**How:** a real-API mode for the contract test, **to be written** that day (an env flag that swaps the recording fetch for the real one; ~30 requests, cents). Pass: every request 200, every body valid.

## 2. `eval:rag` and `eval:rag:indic` with real models

**What:** `npm run eval:rag:real` (the 230-question set, real answers, embeddings and reranker) and `npm run eval:rag:indic` with the real embedding provider.

**Pass (plan §10.2, real providers on synthetic data):** correct with valid citations ≥ 90%; groundedness ≥ 98% by review of a sample, 100% of numbers; hallucinated values 0; appropriate abstention ≥ 95%; recall@8 ≥ 0.90, MRR ≥ 0.75; **confidently wrong 0**; the leak and injection gates 0.

**Then:** recalibrate the reranker's thresholds on its real score scale (dev split only), and record the new numbers beside the mock ones. Never copy a mock number into a real column.

## 3. `phase8.json`, once

**What:** `npm run eval:rag:sealed -- --phase 8 --split phase8`. Sealed in Phase 7b (sha-256 recorded in [RAG_INDIC_BENCHMARK.md](RAG_INDIC_BENCHMARK.md)), held for the first real-provider run, **never run or read before**. The script refuses a second run and records the result in the ledger.

**Only after steps 1 and 2 pass**, and after any tuning on the dev split is finished: the split is the honest number for the real system, and it can be spent only once.

## 4. The embedding comparison on Mumbai hardware

**What:** close ADR 0005's part A with numbers from the machine class production would use: Voyage `voyage-multilingual-2` (through the API, from Mumbai) against the self-hosted candidates (`python scripts/indic-embed.py corpus.json out.json BAAI/bge-m3` and `intfloat/multilingual-e5-large`) on a Mumbai instance, through `npm run eval:rag:indic -- --vectors …`.

**Measure:** recall@5 by language and script (same-script, inflected, transliterated, cross-script), p95 embedding latency, cost per million tokens (or per instance-hour). **Output:** a new ADR that supersedes ADR 0005 part A.

## 5. Token calibration

**What:** `npm run bench:rag:tokens` estimates each mode's tokens from the exact prompts; step 2's real run records what the providers actually counted (`AiInteraction`). Compare per mode; if the estimate is off by more than 10%, correct the estimator and re-run.

**Then:** regenerate the cost benchmark (`npx tsx scripts/cost-benchmark.ts`, [COST_BENCHMARK.md](COST_BENCHMARK.md)) from measured tokens, and confirm the price table (`src/lib/rag/prices.ts`: `confirmed: true` only when the owner confirms the account's actual rates).

## 6. The per-language evaluations that let each language switch on

**What:** for each of the eleven languages, the real-provider evaluation of that language's questions (the language group of the evaluation set, plus the Indic benchmark's cases for it), recorded as an `AiLanguageEvaluation`. A language is switched on only with its evaluation (the console's `LANGUAGE_ON` action refuses without one, and is two-person).

**Pass:** recall@8 ≥ 0.85 for that language, and confidently wrong 0. A language that misses stays off for free-text questions and is listed as not supported; the rest of the app still works in it.

## Also waiting for staging (not provider keys)

- `npm run staging:check` against staging, and the platform account preflight (decision 3a) passing.
- The restore rehearsal on staging (PITR) from [BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md), and the nightly Storage copy set up.
- `perf:load` on staging hardware (the local numbers are this laptop's), to confirm the compute size in the cost benchmark.
- Paging for the alerts in [MONITORING.md](MONITORING.md).
- `staging:document` (one real PDF through Supabase Storage) once a synthetic facility and patient exist there (the demo seed is refused on staging).
