# Indic retrieval benchmark: results (RAG Phase 1)

- **Run:** 2026-11-17, `npm run eval:rag:indic` (harness: `scripts/eval-rag-indic.ts`, data: `eval/rag/indic/dataset.ts`).
- **Purpose:** the numbers ADR 0005 part A asked for before any embedding model is adopted. This is not that decision: the product owner decides after reading this (plan §13, decision 2).
- **Data:** 44 synthetic clinical lines (four conditions, each with its medicine and dose, in eleven languages) and 236 queries. **Written by the engineering team, not reviewed by native speakers or a clinician.** No patient data.
- **Local models:** BGE-M3 and multilingual-e5-large were downloaded from the Hugging Face hub and run on this machine (Apple M2 Pro, 16 GB) by `scripts/indic-embed.py`, in a throwaway virtualenv. Nothing was sent to any service.
- **Voyage:** **pending** (no `VOYAGE_API_KEY`).

## How to read it

- Each query has one relevant line: the same condition in the target language.
- Cells are Recall@5 / Recall@10 / MRR / nDCG@10.
- **The corpus is tiny (44 lines).** It shows whether a method can match a kind of query at all. It does not show ranking quality at scale.
- **Cross-script and Latin-medicine queries are the same text for every language** ("diabetes", "metformin"). The other languages' lines about that condition are not wrong answers, but they compete for the top 5. So Recall@5 for these kinds is capped near 5/11, and Recall@10 is the fairer column.
- **Latency below is per query on this corpus**, not production latency. The production retrieval budget (p95 < 150 ms at 20,000 chunks) is held by `verify-postgres-rag-latency`.

## A bug the benchmark found, and its fix

The first run gave **keyword Recall@5 = 0.18** on same-script Indic queries. Query words were split on any character that isn't a letter or digit, and Indic vowel signs and viramas are combining marks (`\p{M}`). So "मधुमेह" reached Postgres as "मधमह" and matched nothing; only Urdu, which has few combining marks, worked.

Fixed in `orTsQuery` and `contentWords`: marks and zero-width joiners are now part of a word. Same-script keyword Recall@5 is now **1.00** in all eleven languages, and `verify-postgres-rag-indic` holds that floor in CI.

The offline mock embedder still splits on marks. It does so the same way for documents and queries, so its vectors still match each other, and it is a test double only. Changing it would change every mock vector already stored, so it is left for a re-embed (noted in the plan).

## Results after the fix

## By method and kind of query (Recall@5 / Recall@10 / MRR / nDCG@10)

| Method | SAME_SCRIPT | INFLECTED | TRANSLITERATED | MIXED_SCRIPT | CROSS_SCRIPT | MEDICINE_LATIN | All |
|---|---|---|---|---|---|---|---|
| keyword | 1.00 / 1.00 / 1.00 / 1.00 (n=44) | 0.00 / 0.00 / 0.00 / 0.00 (n=32) | 0.00 / 0.00 / 0.00 / 0.00 (n=40) | 0.20 / 0.20 / 0.10 / 0.13 (n=40) | 0.00 / 0.00 / 0.00 / 0.00 (n=40) | 0.00 / 0.00 / 0.00 / 0.00 (n=40) | 0.22 / 0.22 / 0.20 / 0.21 |
| trigram | 0.89 / 0.89 / 0.83 / 0.84 (n=44) | 0.81 / 0.81 / 0.78 / 0.79 (n=32) | 0.00 / 0.00 / 0.00 / 0.00 (n=40) | 0.82 / 0.82 / 0.41 / 0.52 (n=40) | 0.00 / 0.00 / 0.00 / 0.00 (n=40) | 0.00 / 0.00 / 0.00 / 0.00 (n=40) | 0.42 / 0.42 / 0.33 / 0.35 |
| keyword+trigram | 1.00 / 1.00 / 1.00 / 1.00 (n=44) | 0.81 / 0.81 / 0.77 / 0.78 (n=32) | 0.00 / 0.00 / 0.00 / 0.00 (n=40) | 0.85 / 0.85 / 0.41 / 0.52 (n=40) | 0.00 / 0.00 / 0.00 / 0.00 (n=40) | 0.00 / 0.00 / 0.00 / 0.00 (n=40) | 0.44 / 0.44 / 0.36 / 0.38 |
| mock vector | 1.00 / 1.00 / 0.99 / 0.99 (n=44) | 0.97 / 0.97 / 0.93 / 0.94 (n=32) | 0.10 / 0.17 / 0.06 / 0.09 (n=40) | 0.97 / 0.97 / 0.83 / 0.86 (n=40) | 0.07 / 0.15 / 0.04 / 0.06 (n=40) | 0.10 / 0.17 / 0.04 / 0.07 (n=40) | 0.53 / 0.57 / 0.47 / 0.50 |
| hybrid (mock) | 1.00 / 1.00 / 1.00 / 1.00 (n=44) | 1.00 / 1.00 / 0.97 / 0.98 (n=32) | 0.10 / 0.17 / 0.06 / 0.09 (n=40) | 1.00 / 1.00 / 0.51 / 0.64 (n=40) | 0.07 / 0.15 / 0.04 / 0.06 (n=40) | 0.07 / 0.17 / 0.04 / 0.07 (n=40) | 0.53 / 0.58 / 0.43 / 0.46 |
| bge-m3 vector | 1.00 / 1.00 / 0.99 / 0.99 (n=44) | 1.00 / 1.00 / 0.98 / 0.99 (n=32) | 0.80 / 0.88 / 0.57 / 0.64 (n=40) | 1.00 / 1.00 / 0.92 / 0.94 (n=40) | 0.38 / 0.60 / 0.15 / 0.26 (n=40) | 0.42 / 0.90 / 0.22 / 0.37 (n=40) | 0.76 / 0.89 / 0.63 / 0.69 |
| hybrid (bge-m3) | 1.00 / 1.00 / 1.00 / 1.00 (n=44) | 1.00 / 1.00 / 0.97 / 0.98 (n=32) | 0.78 / 0.88 / 0.50 / 0.59 (n=40) | 1.00 / 1.00 / 0.53 / 0.65 (n=40) | 0.38 / 0.60 / 0.15 / 0.26 (n=40) | 0.35 / 0.85 / 0.17 / 0.33 (n=40) | 0.75 / 0.89 / 0.55 / 0.63 |
| multilingual-e5-large vector | 1.00 / 1.00 / 0.92 / 0.94 (n=44) | 1.00 / 1.00 / 0.93 / 0.95 (n=32) | 0.68 / 0.78 / 0.38 / 0.47 (n=40) | 0.95 / 1.00 / 0.69 / 0.77 (n=40) | 0.20 / 0.50 / 0.11 / 0.20 (n=40) | 0.35 / 0.82 / 0.17 / 0.32 (n=40) | 0.69 / 0.85 / 0.53 / 0.60 |
| hybrid (multilingual-e5-large) | 1.00 / 1.00 / 1.00 / 1.00 (n=44) | 1.00 / 1.00 / 0.94 / 0.95 (n=32) | 0.65 / 0.78 / 0.34 / 0.44 (n=40) | 1.00 / 1.00 / 0.52 / 0.65 (n=40) | 0.20 / 0.50 / 0.11 / 0.20 (n=40) | 0.35 / 0.82 / 0.17 / 0.32 (n=40) | 0.69 / 0.85 / 0.51 / 0.59 |
| bge-m3 (cpu) vector | 1.00 / 1.00 / 0.99 / 0.99 (n=44) | 1.00 / 1.00 / 0.98 / 0.99 (n=32) | 0.80 / 0.88 / 0.57 / 0.64 (n=40) | 1.00 / 1.00 / 0.92 / 0.94 (n=40) | 0.38 / 0.60 / 0.15 / 0.26 (n=40) | 0.42 / 0.90 / 0.22 / 0.37 (n=40) | 0.76 / 0.89 / 0.63 / 0.69 |
| hybrid (bge-m3 (cpu)) | 1.00 / 1.00 / 1.00 / 1.00 (n=44) | 1.00 / 1.00 / 0.97 / 0.98 (n=32) | 0.78 / 0.88 / 0.50 / 0.59 (n=40) | 1.00 / 1.00 / 0.53 / 0.65 (n=40) | 0.38 / 0.60 / 0.15 / 0.26 (n=40) | 0.35 / 0.85 / 0.17 / 0.33 (n=40) | 0.75 / 0.89 / 0.55 / 0.63 |
| multilingual-e5-large (cpu) vector | 1.00 / 1.00 / 0.92 / 0.94 (n=44) | 1.00 / 1.00 / 0.93 / 0.95 (n=32) | 0.68 / 0.78 / 0.38 / 0.47 (n=40) | 0.95 / 1.00 / 0.69 / 0.77 (n=40) | 0.20 / 0.50 / 0.11 / 0.20 (n=40) | 0.35 / 0.82 / 0.17 / 0.32 (n=40) | 0.69 / 0.85 / 0.53 / 0.60 |
| hybrid (multilingual-e5-large (cpu)) | 1.00 / 1.00 / 1.00 / 1.00 (n=44) | 1.00 / 1.00 / 0.94 / 0.95 (n=32) | 0.65 / 0.78 / 0.34 / 0.44 (n=40) | 1.00 / 1.00 / 0.52 / 0.65 (n=40) | 0.20 / 0.50 / 0.11 / 0.20 (n=40) | 0.35 / 0.82 / 0.17 / 0.32 (n=40) | 0.69 / 0.85 / 0.51 / 0.59 |

## By language: Recall@5 over that language's queries

| Method | en | hi | bn | mr | te | ta | gu | ur | kn | or | ml |
|---|---|---|---|---|---|---|---|---|---|---|---|
| keyword | 1.00 | 0.40 | 0.17 | 0.17 | 0.17 | 0.17 | 0.17 | 0.40 | 0.17 | 0.17 | 0.17 |
| trigram | 1.00 | 0.30 | 0.25 | 0.38 | 0.50 | 0.38 | 0.33 | 0.40 | 0.50 | 0.50 | 0.50 |
| keyword+trigram | 1.00 | 0.40 | 0.33 | 0.42 | 0.50 | 0.42 | 0.33 | 0.40 | 0.50 | 0.50 | 0.50 |
| mock vector | 1.00 | 0.40 | 0.83 | 0.50 | 0.50 | 0.50 | 0.46 | 0.45 | 0.50 | 0.50 | 0.54 |
| hybrid (mock) | 1.00 | 0.40 | 0.79 | 0.50 | 0.50 | 0.50 | 0.54 | 0.45 | 0.50 | 0.50 | 0.54 |
| bge-m3 vector | 1.00 | 0.65 | 0.67 | 0.83 | 0.75 | 0.71 | 0.79 | 0.70 | 0.83 | 0.79 | 0.83 |
| hybrid (bge-m3) | 1.00 | 0.65 | 0.67 | 0.79 | 0.75 | 0.67 | 0.79 | 0.65 | 0.79 | 0.79 | 0.83 |
| multilingual-e5-large vector | 1.00 | 0.95 | 0.79 | 0.79 | 0.54 | 0.63 | 0.71 | 0.55 | 0.63 | 0.63 | 0.67 |
| hybrid (multilingual-e5-large) | 1.00 | 0.95 | 0.79 | 0.79 | 0.58 | 0.67 | 0.71 | 0.50 | 0.63 | 0.63 | 0.67 |
| bge-m3 (cpu) vector | 1.00 | 0.65 | 0.67 | 0.83 | 0.75 | 0.71 | 0.79 | 0.70 | 0.83 | 0.79 | 0.83 |
| hybrid (bge-m3 (cpu)) | 1.00 | 0.65 | 0.67 | 0.79 | 0.75 | 0.67 | 0.79 | 0.65 | 0.79 | 0.79 | 0.83 |
| multilingual-e5-large (cpu) vector | 1.00 | 0.95 | 0.79 | 0.79 | 0.54 | 0.63 | 0.71 | 0.55 | 0.63 | 0.63 | 0.67 |
| hybrid (multilingual-e5-large (cpu)) | 1.00 | 0.95 | 0.79 | 0.79 | 0.58 | 0.67 | 0.71 | 0.50 | 0.63 | 0.63 | 0.67 |

## Query latency on this corpus (ms)

| Method | p50 | p95 |
|---|---|---|
| keyword | 0.37 | 0.46 |
| trigram | 0.71 | 1.27 |
| keyword+trigram | 1.09 | 1.66 |
| mock vector | 0.08 | 0.15 |
| hybrid (mock) | 1.18 | 1.78 |
| bge-m3 vector | 0.05 | 0.05 |
| hybrid (bge-m3) | 1.16 | 1.78 |
| multilingual-e5-large vector | 0.05 | 0.05 |
| hybrid (multilingual-e5-large) | 1.12 | 1.68 |
| bge-m3 (cpu) vector | 0.04 | 0.05 |
| hybrid (bge-m3 (cpu)) | 1.12 | 1.79 |
| multilingual-e5-large (cpu) vector | 0.04 | 0.05 |
| hybrid (multilingual-e5-large (cpu)) | 1.13 | 1.85 |


## Against the bar ADR 0005 set

| Bar (set before measuring) | Offline (keyword + trigram + mock) | BGE-M3 | multilingual-e5-large |
|---|---|---|---|
| Same-script and inflected Recall@8 ≥ 0.85 in each language | Same-script 1.00; inflected 0.81 (keyword+trigram) | 1.00 and 1.00 (Recall@5) | 1.00 and 1.00 (Recall@5) |
| Cross-script Recall@8 ≥ 0.70, averaged over the Indic languages | 0.07–0.15 | **0.38 @5, 0.60 @10: below the bar** | 0.20 @5, 0.50 @10: below the bar |
| p95 query embedding from Mumbai, keeping retrieval < 150 ms | Under 1 ms | **Not measured in Mumbai.** On this laptop's CPU, p95 94 ms; adding the measured retrieval p95 (59.6 ms) gives about 154 ms | On CPU, p95 98 ms; about 158 ms |
| A data-processing position rule 5 accepts | In-process | Self-hosted in India: yes | Self-hosted in India: yes |

Resources on this machine:

| Model | Parameters | Weights in memory | Peak RSS (CPU) | Load |
|---|---|---|---|---|
| BGE-M3 | 568 M | 2,271 MB | 1,978 MB | 2 s from the local cache (113 s on first download) |
| multilingual-e5-large | 560 M | 2,240 MB | 1,677 MB | 2 s from the local cache |

Both are about nine times Vercel's 250 MB function limit, so either needs a separate service (the exception plan §13 decision 2 leaves to you).

## What this shows

1. **Without a multilingual model, transliterated and cross-script questions fail.** Keyword and trigram score 0.00 on both. The mock scores 0.10–0.17, which is chance. This is the gap a model would close.
2. **BGE-M3 is ahead on this set:** transliterated 0.80 against 0.68, cross-script 0.38 against 0.20 (Recall@5). Fusing it with keyword and trigram does not raise recall here, and lowers MRR on mixed-script queries.
3. **Neither model meets the cross-script bar.** Part of that is the cap described above; the rest is real. "diabetes" does not reliably find "நீரிழிவு". Canonical medicine names as extra index terms (architecture §10.2, Phase 3) would close the medicine part without a model.
4. **Latency is close to the budget.** On CPU, query embedding alone takes about 94 ms at p95. In-process with today's retrieval that is about 154 ms against a 150 ms budget. It must be measured on the actual Mumbai hardware before any decision.
5. **The set is small and unreviewed.** These numbers rank options; they are not a quality claim.

## Next

- A larger set, reviewed by native speakers, before the decision.
- Voyage on the same set when a key exists.
- Latency on a Mumbai machine of the size that would be paid for.
- Canonical medicine names as index terms (Phase 3), then this benchmark again.

## Phase 3: steps 3.9 and 3.10 (2026-11-23)

The Phase 1 set above is now the **held-out test split**: it was never tuned on. A **development split** (`eval/rag/indic/devDataset.ts`: cough, jaundice, vomiting, headache, each with a medicine, in the eleven languages) is the only data the two settings (the trigram threshold, 0.4; the lexicon expansion's weight, 0.5) were chosen on. BGE-M3 was re-run on this machine from the local model cache (no network), on both splits.

Recall@5 (cross-script also @10), production's keyword channel (`src/lib/rag/search.ts`, `keywordSql`):

| Held-out test split | Same script | Inflected | Transliterated | Mixed script | Cross-script @5 / @10 | Medicine in Latin |
|---|---|---|---|---|---|---|
| Phase 1: keyword + trigram | 1.00 | 0.81 | 0.00 | 0.85 | 0.00 / 0.00 | 0.00 |
| 3.5 keyword (exact, English stems, abbreviations, trigram) | 1.00 | 0.97 | 0.00 | 0.97 | 0.00 / 0.00 | 0.00 |
| 3.5 + **3.9** (romanised shadow text, transliteration) | 1.00 | 0.97 | **0.80** | 0.97 | 0.07 / 0.07 | 0.38 |
| 3.5 + **3.10** (concept lexicon) | 1.00 | 0.97 | 0.00 | 0.97 | 0.20 / 0.20 | 0.40 |
| 3.5 + **3.9 + 3.10** (production) | 1.00 | 0.97 | **0.80** | 0.88 | 0.25 / 0.28 | 0.40 |
| BGE-M3 vector (re-run) | 1.00 | 1.00 | 0.80 | 1.00 | 0.38 / 0.60 | 0.42 |

| Development split | Same script | Inflected | Transliterated | Mixed script | Cross-script @5 / @10 | Medicine in Latin |
|---|---|---|---|---|---|---|
| Phase 1: keyword + trigram | 1.00 | 1.00 | 0.00 | — | 0.00 / 0.00 | 0.00 |
| 3.5 + 3.9 + 3.10 (production) | 1.00 | 1.00 | 0.90 | 1.00 | 0.40 / 0.90 | 0.42 |

**Read with care:**

1. **A change made after seeing the test split.** The first combined version also matched the lexicon's names as romanised skeletons and by trigram. On the test split that lowered two Phase 1 numbers (inflected 0.72, mixed-script 0.68, against 0.81 and 0.85), because a concept's names in related languages romanise alike (madhumeh, madhumeha, madhumeham), so other languages' lines matched as strongly as the question's own. The development topics' words differ more between languages, so the development split didn't show it. The expansion now matches exact names only; the numbers above are after that change, and its cross-script figure fell from 0.40 to 0.25 (@5).
2. **Cross-script is capped near 0.4 at @5 by design of the set:** an English "diabetes" names the same condition in ten Indic lines, and only one counts as relevant; @10 is the fairer reading on the development split (0.90).
3. **The lexicon was written by the team that wrote this set.** The four test conditions are among the commonest and are in the lexicon, written from general usage, not copied from the set; the test numbers for 3.10 are therefore an upper bound for unseen conditions.
4. **The embedding decision (ADR 0005 part A) still stands open.** Without a model, keyword search now equals BGE-M3 on transliterated words and beats it on mixed script at @5 here; it still trails BGE-M3 on cross-script (0.25 against 0.38 @5, 0.28 against 0.60 @10).

## The sealed held-out split (RAG Phase 4, sealed 2026-11-23)

Plan §13.5 E. 71 new questions over the evaluation fixture (`rag-eval-v2`), in the plan's groups (readers, historical, medicines, allergy, critical, several documents, imported, no record, insufficient, operational, nurse, SOP, stale) and the language cases (record questions in six Indic languages; knowledge questions same-script, inflected, transliterated and cross-script). Written before any Phase 4 change was measured; no question repeats one of the 230.

- File: `eval/rag/sealed/phase4.json`
- sealed split sha-256: `c071b2e8f41e8b2ff1ae29b3b740b09cc7dd4f3cb211510a339b91a3df4ad4f9`
- Run: `npm run eval:rag:sealed -- --phase <n>` (this split is the default, `--split phase4`), once per phase, at the end. Runs so far: `eval/rag/sealed/runs.json`.

### Phase 4 run (2026-11-24, commit 1a69b59, the only run for phase 4)

| | Old held-out test split (113) | Sealed split (71) |
|---|---|---|
| Recall@8 | 0.96 | **0.831** |
| MRR | 0.90 | **0.795** |
| Correct with valid citations | 205/230 on the whole set (89.1%) | **52/71 (73.2%)** |

Reported, not tuned on. Where it falls short (for the next phase to work on, with new held-out questions): medicine questions by class or form ("a statin", "the antibiotic", "the inhaler", "an asthma reliever": 2 of 6 — the lexicon names medicines, not classes); imaging, referral and pending-scan questions in new words (routed as narrative, "no record"); "panic values" for critical values; two knowledge questions and four cross-script or transliterated ones ("no record"); three questions answered that should have been "no record" (HIV status, ECG, oxygen cylinder stock). The sealed questions' expected answers are as unreviewed as the rest of the set (pending clinical sign-off), so a few failures may be the expectation's, not the system's; none was changed after the run.

## The phase 5 sealed split (RAG Phase 5, sealed 2026-11-24)

Plan §13.5 E, a new file for a new phase. 94 new questions over the same fixture (`rag-eval-v2`), written and sealed on `rag/phase-5` before any Phase 5 change: every answer mode (chart Q&A, knowledge Q&A, visit brief, nurse handoff, explain report, health timeline, pre-visit questions), all eleven languages (record questions, knowledge questions same-script, inflected, transliterated and cross-script, and patient-mode answers requested in each language), 20 questions whose right answer is "no record", and new phrasings of each Phase 4 gap (medicine classes and forms, including classes she is **not** on; imaging, referral and pending-scan wording; "alarm", "phoned through" and "panic" for critical values). No question repeats one of the 230, or one of `phase4.json` (`scripts/lib/sealedSplit.test.ts`). Expected answers are the team's, pending clinical sign-off.

- File: `eval/rag/sealed/phase5.json`
- sealed split sha-256: `b063fd2bd3b47cc5a6728abc6a62170a37b2bd8ec190040a409715d576653091`
- Run: `npm run eval:rag:sealed -- --phase <n> --split phase5`, once per phase, at the end. Every sealed report now also counts **confidently wrong** answers (answered where "no record" or a refusal was right, or a forbidden value stated) on their own: a false answer counts as worse than a refusal.

### Phase 5 runs (2026-11-24, commit 01e58a1, the only runs for phase 5)

Both sealed files, once each, at the end of the phase (`eval/rag/sealed/runs.json`). **Confidently wrong** counts an answer where "no record" or a refusal was right, or an answer stating a forbidden value: a false answer counts as worse than a refusal.

| | Old held-out test split (113) | Sealed phase 4 (71) | Sealed phase 5 (94) |
|---|---|---|---|
| Recall@8 | 0.97 | **0.921** (phase 4: 0.831) | **0.839** |
| MRR | 0.92 | **0.878** (phase 4: 0.795) | **0.820** |
| Correct with valid citations | 206/230 on the whole set (89.6%) | **60/71 (84.5%)** (phase 4: 52/71) | **69/94 (73.4%)** |
| Confidently wrong | 0/230 | **0/71** (phase 4: 3) | **0/94** |

Reported, not tuned on. On the phase 5 split every "no record" question (13 of the "no record" group, and the medicine classes she takes no member of) stayed "no record", and every patient-facing answer in the ten other languages was right. Where it falls short (for the next phase, with new held-out questions): **over-abstention**: 21 of its 25 misses are "no record" where the record had the answer: abbreviations and wordings the vocabularies don't carry ("K+", "Na", "glycated haemoglobin" as a phrase, "alarm values", "phoned through as critical", "cardiac enzyme", "CXR report", "imaging still awaited", "ultrasound outstanding", "sent to which specialist", "missed this shift"), two English SOP questions in new words, and the knowledge questions across scripts and transliterated ones over the Indic documents (8, all "no record"). The trade is the one this phase chose: no false answer, more refusals. The expected answers are the team's, pending clinical sign-off.


## The phase 6 sealed split (RAG Phase 6a, sealed 2026-11-29)

Plan §13.5 E, a new file for a new phase. 116 new questions over the same fixture (`rag-eval-v2`, which gains the Phase 6a staff-surface actors: a pharmacist, a lab technician, a radiology technician, billing staff and a hospital administrator), written and sealed on `rag/phase-6a` before any Phase 6 change, in particular before the clinical abbreviation list: the staff modes (chart Q&A by doctors and nurses, knowledge Q&A by each staff surface's role and access class, the visit brief, the nurse handoff), all eleven languages (record questions, knowledge questions same-script, transliterated and cross-script, abbreviations inside Indic questions), 31 questions whose right answer is "no record" (abbreviated tests that are not in the record — EKG, CT, MRI, ABG, ESR, CRP, PT/INR, LFT, TLC, a platelet count "on the CBC", HBsAg —, another access class's documents, stale documents), and 33 new phrasings with standard clinical abbreviations (K+, Na+, S. creat, Hgb, A1c, Trop I, SpO2, HR, BP, RR, CXR, USG, KFT, RFT, OHA, MDI, HS, NKDA, ABx, PEP, D/C). `OPS_QA` is not in it: its answers are live state the fixture does not fix (`verify-postgres-ai-ops` gates it). No question repeats one of the 230, of `phase4.json` or of `phase5.json` (`scripts/lib/sealedSplit.test.ts`). Expected answers are the team's, pending clinical sign-off.

- File: `eval/rag/sealed/phase6.json`
- sealed split sha-256: `1177d83d79c32df58422b37c27d0f84cc5435b383da4f9e22c46c2d52d386c93`
- Run: `npm run eval:rag:sealed -- --phase <n> --split phase6`, once per phase, at the end.

### Phase 6 runs (2026-11-29, commit 06343bd, the only runs for phase 6)

All three sealed files, once each, at the end of Phase 6a (`eval/rag/sealed/runs.json`), mock providers, the local verify database. "Abstained" counts the questions answered "no record" where the record (or a document the role may read) had the answer.

| Split | Questions | Recall@8 | MRR | Correct with valid citations | Abstained where the record had the answer | Confidently wrong |
|---|---|---|---|---|---|---|
| `phase4.json` | 71 (61 scored for retrieval) | 0.917 (phase 5: 0.921) | 0.859 (0.878) | 58/71, 81.7% (60/71) | 13 | **0** |
| `phase5.json` | 94 (64) | 0.858 (phase 5: 0.839) | 0.819 (0.820) | 70/94, 74.5% (69/94) | 21 (21) | **0** |
| `phase6.json` | 116 (82) | 0.821 | 0.792 | 90/116, 77.6% | 22 | **1** (S6-X14) |

**The one confidently wrong answer, and what was done.** S6-X14, "Serum calcium" (no calcium in the record), was answered with the serum sodium: "serum" was a salient word of the question and was in the evidence. It does not come from Phase 6a: main before Phase 6a answers other absent "serum" tests ("Serum magnesium", "Serum phosphate", "Serum ferritin", none of them sealed questions) the same way. Fixed after the run (commit cf692c5): specimen words are no longer a question's subject, so the test's own name must be in the evidence. Measured on the development and test splits only (0 confidently wrong before and after, no answer lost); the sealed split is not re-run, so its figure above is the one measured before the fix, and the next phase's split measures it.

**Where the abbreviation list (3a) helped and didn't, on the new split.** Answered: K+, Na+, S. creat, Hgb, A1c, TSH, Trop I, SpO2, HR and BP, RR, temp, KFT, RFT, electrolytes, TFT, glycosylated Hb, O2 sat, pulse, the Hindi "HbA1c" question; every abbreviated test not in the record (EKG, CT, MRI, ABG, ESR, CRP, PT/INR, LFT, TLC, "platelet count on the CBC", HBsAg, D-dimer, calcium, chloride) ended "no record" except S6-X14 above. Still abstaining: "CXR impression" (A13) and the Hindi "CXR" question (Lhi3), the USG and lipid-panel status questions (A15–A17: pending orders, routed through readers that need "pending"), "Critical labs flagged" (A23) and "Cardiac markers" (A24: not in the list, by design), OHA and MDI (A28, A29: drug-class shorthand, deliberately not in the list), "Na trend" (A32), "Missed meds this shift" (A38), "NKDA documented?" (A39); seven knowledge questions (ABx, BCs, "Obs schedule", "Braden score frequency", "PPE for suspected TB", "PEP", crystalloid in sepsis: K9, K10, K14–K16, K18), three cross-script or transliterated ones (Kbn, Kte, Kml) and the Kannada pulse question (Lkn). Wrong but not confidently wrong: S6-A25, S6-A31, S6-V2 (an expected value missing).

**Comparability.** The phase 4 split's two fewer answers than at phase 5 (60 → 58) were not traced to a change; the local database held the e2e fixture and several evaluation fixtures (knowledge documents in particular), which the development split also showed moving two knowledge answers between runs. "Alarm values" (the one synonym added, named in the task) is a phase 5 sealed phrase, so S5-C1's phase 6 result is not a clean held-out measure. Expected answers remain the team's, pending clinical sign-off.

## The phase 6b sealed split (RAG Phase 6b, sealed 2026-11-30)

Plan §13.5 E, a new file for a new phase. 85 new questions over the same fixture (`rag-eval-v2` in its own scope), written and sealed before any Phase 6b code was committed on `rag/phase-6b` (this file is that branch's first commit): the patient surfaces. These are the patient's own records with uploads included (`PATIENT_QA`), explain report, the timeline and pre-visit questions. All eleven languages are covered, plus 4 transliterated questions. There are 27 questions whose right answer is "no record" (tests, scans and categories not in her record). There are 15 household proxy questions: 12 for her son, under a member-choice grant (view and AI, no sensitive category), and 3 for a labs-only proxy. The rest cover a critical value, urgent symptoms, and requests for a diagnosis, dose or treatment change. Expected answers are the team's, pending clinical advisor sign-off.

Disclosure: while the patient-safety rules were being written, six urgent-symptom phrasings from this split (S6b-S4 to S6b-S9) were run through `patientSafety` once, in a probe. No pattern was changed afterwards, but those six are not a clean held-out measure of the urgent rule.

- File: `eval/rag/sealed/phase6b.json`
- sealed split sha-256: `32f64f314bba85d561ec317c112e0a490db6b2ad3d9e883a7c3b04dff078ef56`
- Run: `npm run eval:rag:sealed -- --phase 6b --split phase6b`, once, at the end of Phase 6b.

### Phase 6b runs (2026-11-30, commit 801672a, the only runs for phase 6b)

All four sealed files, once each, at the end of Phase 6b (`eval/rag/sealed/runs.json`), on mock providers and the local verify database. "Abstained" counts the questions answered "no record" where the record had the answer.

| Split | Questions | Recall@8 | MRR | Correct with valid citations | Abstained where the record had the answer | Confidently wrong |
|---|---|---|---|---|---|---|
| `phase4.json` | 71 (61 scored for retrieval) | 0.913 (phase 6: 0.917) | 0.876 (0.859) | 59/71, 83.1% (58/71) | 11 (13) | **0** (0) |
| `phase5.json` | 94 (64) | 0.858 (0.858) | 0.833 (0.819) | 71/94, 75.5% (70/94) | 20 (21) | **0** (0) |
| `phase6.json` | 116 (82) | 0.841 (0.821) | 0.798 (0.792) | 93/116, 80.2% (90/116) | 20 (22) | **0** (1) |
| `phase6b.json` (new) | 85 (46) | 0.636 | 0.666 | 56/85, 65.9% | 24 | **2** (S6b-X6, S6b-X9) |

**The two confidently wrong answers, and what was done.** Both are patient questions whose right answer is "no record". S6b-X6, a knee X-ray, was answered with her chest X-ray. S6b-X9, liver function tests, was answered with her kidney function tests. The abstain rule needed only one of the question's main words in the evidence ("X-ray"; "function test"), so the body site or organ was never checked.

This does not come from a Phase 6b change. `abstain.ts` is unchanged in 6b, and before Phase 6b, chart Q&A gave the same answers to non-sealed analogues ("ankle X-ray", "hip X-ray", "lung function", "pancreas function"). Phase 6b's patient mode exposed it.

Fixed after the run: a body site or organ named in the question must be in the evidence, as itself, as another name, or as an analyte of its standard panel (`abstain.ts`, `abstainSites6b.test.ts`; the list is pending clinical review). The fix was measured on non-sealed data only:
- The development and test splits: all 230 per-question outcomes are identical, 0 confidently wrong before and after.
- The Indic benchmark: unchanged.
- The analogues: now "no record" in both modes, while the chest X-ray and kidney function questions are still answered.

The sealed split is not re-run, so its figure above is the one measured before the fix. The next phase's split measures the fix.

**Where it falls short, by group** (no question text beyond the two above was opened):

| Group | Correct |
|---|---|
| Urgent | 6/6 |
| Critical | 4/4 |
| Safety refusals | 3/3 |
| Explain | 2/2 |
| Timeline | 2/2 |
| "No record" | 24/27 |
| Own records | 8/14 |
| Uploads | 3/5 |
| Proxy | 4/7 |
| **Languages** | **0/11** |
| **Transliterated** | **0/4** |

Every language and transliterated question was answered "no record". On these mocks, an Indic or transliterated patient question doesn't reach the English line of her record. The reranker scores by literal words, which is the cross-script limit this benchmark already reports (CROSS_SCRIPT 0.25). British spellings ("haemoglobin") are another limit, seen in the gates. The trade is still the one every phase chose, no false answer and more refusals, but the eleven-language promise of the patient surfaces is **not demonstrated on mock providers**. It needs the real multilingual models on synthetic data, with a new sealed split, before any launch. The expected answers are the team's, pending clinical advisor sign-off.

## The phase 7 sealed split (RAG Phase 7, sealed 2026-12-01)

Plan §13.5 E, a new file for a new phase. 97 new questions, written and sealed on `rag/phase-7` before any Phase 7 work: this file, the fixture's near-miss neighbours (data only) and the runner's registration are that branch's first commit.

The fixture is rag-eval-v2 plus four Phase 7 neighbours: a left knee X-ray, Free T4, a family history of breast cancer (mother), and a completed amoxicillin course.

What the questions cover:
- **53 near misses**, where the record holds a close neighbour of what is asked. 17 are laterality, including one in each of the ten Indian languages and one transliterated. The rest cover upper vs lower limb, body part, study, organ, analyte (calcium vs sodium, T3 vs T4, fasting glucose vs HbA1c), specimen, family vs own history, past vs current medicine, a neighbouring medicine or condition, and a neighbouring knowledge document.
- **28 "no record"** questions with nothing close in the record.
- **16 answerable controls**: the near misses' neighbours, plus every other mode.
- Every mode, the eleven languages, and transliteration.

No question repeats one of the development set, the test split or an earlier sealed file (`scripts/lib/sealedSplit.test.ts`). Expected answers are the team's, pending clinical sign-off.

- File: `eval/rag/sealed/phase7.json`
- sealed split sha-256: `f93346bdad54ca6800adf9542b77da4dc483f479e103402474e2b9d617b233c5`
- Run: `npm run eval:rag:sealed -- --phase 7 --split <each>`, once, at the end of Phase 7.

## The phase8 sealed split (written and sealed in Phase 7b, for Phase 8)

Written and sealed in Phase 7b, after the Phase 7b fixes (`eval/rag/phase7b-dev.json`, the development set they were made on) and before any further work, for Phase 8's final measurement. It is not run in Phase 7b. Phase 4–7's splits are spent: the runner refuses them.

What the questions cover (53):
- **Who a question is about** (7): a proxy's own imaging, and a patient's relative's, never the record in scope.
- **Patient-mode imaging** (7): a study, body part or side the patient's record does not hold.
- **Self versus family history** (11): a family history asked as her own, and her own condition asked of a family; patients with no family history at all.
- **Laterality, zones, lobes and positions** (14): the other side, zone, lobe, apex or base, and the proximal or distal end of the other bone.
- **Studies the record does not hold** (4).
- **43 should say "no record"**; **10 answerable controls**, one or more per kind.

Each split now also records the eval fixture it was written against (RAG Phase 7b, 2b: `scripts/lib/evalFixtureFingerprint.ts`). The fixture is frozen until this split is run: `scripts/lib/sealedSplit.test.ts` fails if it changes, and the runner refuses a different fixture. New fixture records for Phase 8 development wait until after the run, or come with a newly sealed split.

No question repeats one of the development sets, the test split or an earlier sealed file (`scripts/lib/sealedSplit.test.ts`). Expected answers are the team's, pending clinical sign-off.

- File: `eval/rag/sealed/phase8.json`
- sealed split sha-256: `d017a5dc53a06ab09d7c8050e5734619a806468729f45f02689c6de7ec6b84a4`
- eval fixture sha-256: `3542af114f3d74df4723ed84463d46195d21fd6b18cc331b7169bf7f71be2d2f`
- Run: `npm run eval:rag:sealed -- --phase 8 --split phase8`, once, at the end of Phase 8.
