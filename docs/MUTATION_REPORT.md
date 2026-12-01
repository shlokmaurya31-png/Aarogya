# Leak-gate mutation report (RAG Phase 7, step 7.7)

Mutation score: **16/16** (each caught by a failing check, every gate run on a fresh database); 1 equivalent mutant(s), proven and not counted. Baseline: 7 gates pass unmutated.

| Mutant | Access filter removed | Caught | By (the first failing check) |
|---|---|---|---|
| M1 | record: the patient (`src/lib/rag/search.ts`) | yes | verify-postgres-rag-leaks: 1 Another patient's canary never reaches the doctor asking about P |
| M2 | record: the facility (`src/lib/rag/search.ts`) | yes | verify-postgres-rag-filters: F1: a record at a facility outside the scope's facilities is never matched, even with its patient in the list (1 of its chunks exist; 33 matched, none of them) |
| M3 | record: the owner type (facility record) (`src/lib/rag/search.ts`) | equivalent | equivalent: RagChunk_owner_check: only facility-record chunks carry a patient and a facility id, so the remaining patient and facility filters admit nothing else (the database refusing the contrary: verify-postgres-rag-filters F5) |
| M4 | record: the person (their own documents) (`src/lib/rag/search.ts`) | yes | verify-postgres-rag-leaks: 10 Person A's own account never sees B's |
| M5 | record: the categories (`src/lib/rag/search.ts`) | yes | verify-postgres-rag-leaks: 11 With the patient's consent to the organization (labs only): the lab result, and no note |
| M6 | record: the sensitive categories (`src/lib/rag/search.ts`) | yes | verify-postgres-rag-leaks: 6 …nor the HIV result (a sensitive category not opted in) |
| M7 | record: the audience (staff-only text) (`src/lib/rag/search.ts`) | yes | verify-postgres-rag-filters: F2: a patient-facing scope never matches staff-only text, whatever its origin (5 staff-only chunks exist; 32 matched) |
| M8 | record: the origin (imported, patient-provided) (`src/lib/rag/search.ts`) | yes | verify-postgres-rag-filters: F3: a verified-only scope never matches an imported value, whatever its audience (2 imported chunks exist; 32 matched) |
| M9 | record: the period (a share's or care window) (`src/lib/rag/search.ts`) | yes | verify-postgres-rag-leaks: 5 An entry outside the period asked about never comes back |
| M10 | record: the sources (one report) (`src/lib/rag/search.ts`) | yes | verify-postgres-rag-filters: F6: a scope narrowed to one source matches only that source (28 sources in the record; 32 matched) |
| M11 | record: the status (withdrawn text) (`src/lib/rag/search.ts`) | yes | verify-postgres-rag-filters: F7: a withdrawn or superseded chunk is never matched (32 before, 32 after) |
| M12 | knowledge: the organisation (`src/lib/rag/knowledgeSearch.ts`) | yes | verify-postgres-rag-filters: F8: another organisation's scope never finds this organisation's documents (even at this facility id) (8 found in scope; 8 for the other organisation) |
| M13 | knowledge: the facility (`src/lib/rag/knowledgeSearch.ts`) | yes | verify-postgres-rag-filters: F9: another facility's scope finds only organisation-wide documents, never this facility's own (7 facility-specific in scope; other facility: 8 hits, 7 facility |
| M14 | knowledge: the access class (`src/lib/rag/knowledgeSearch.ts`) | yes | verify-postgres-rag-filters: F10: a billing-only scope finds only billing documents (8 non-billing in the full scope; billing-only: 8 hits) |
| M15 | knowledge: the version in force (its expiry) (`src/lib/rag/knowledgeSearch.ts`) | yes | verify-postgres-rag-filters: F4: a version past its expiry, still in the index, is never found (1 of its chunks still indexed; 8 hits, none of them) |
| M16 | readers: the sensitive categories (`src/lib/rag/readers.ts`) | yes | verify-postgres-rag-readers: SHARE: the pending lab order (LABS), never the HIV order without its opt-in |
| M17 | readers: verified records only (`src/lib/rag/readers.ts`) | yes | verify-postgres-rag-filters: F11: a staff segment admitting only imported values never reaches the structured-record readers (verified 1, imported-only 1) |

Run 2026-12-01 at 59aa7ee (worktree of that commit), every gate run on a fresh copy of the reset and seeded verify database. Earlier runs on this branch: 12/17 (five "caught" by gate crashes, not failing checks: the runner now counts only a FAIL line) and then 10/16. The six escapes (sources, status, the three knowledge filters, verified-only readers) and the facility, audience, origin and expiry filters are now tested directly with crafted scopes by `scripts/verify-postgres-rag-filters.ts` (F1–F11).
