# Load test results

RAG Phase 8a (plan step 8.5). `npm run perf:load` (scripts/perf-load.ts): simulated users in the realistic mix (front desk, doctors, nurses, patients, admins), each signed in as their role, 1–3 seconds between actions, for 5 minutes, against the **production build** on the perf seed (one year of a 200-bed hospital, about 2.9 million rows), mock AI providers. The budget: every endpoint's p95 ≤ 500 ms and no errors.

**The machine:** one `next start` process and the local Postgres (in Colima), on a developer laptop, sharing it with the load generator. Production runs many function instances on Vercel and Supabase compute; these numbers are a floor for the code, not a capacity figure for production. `perf:load` on staging hardware is in [PHASE8_REAL_PROVIDER_PLAN.md](PHASE8_REAL_PROVIDER_PLAN.md).

## Summary (2026-12-02)

| Users | Calls | Throughput | p50 | p95 | p99 | Errors | Within budget |
|---|---|---|---|---|---|---|---|
| 100 | 14,675 | 48.9/s | 38 ms | 125 ms | 211 ms | 0 | **17/17** |
| 200 | 26,017 | 86.7/s | 191 ms | 961 ms | 1,537 ms | 3 (429s, AI rate limit) | **0/17** |

- **100 users:** every endpoint within budget; the slowest p95 is the AI visit brief at 263 ms.
- **200 users:** the single server process is saturated: every endpoint's p95 goes past 500 ms (most 600–1,250 ms; the AI visit brief 4.6 s). Throughput rose only 1.8× for 2× the users. The 3 errors are the AI per-user rate limit (429) refusing visit briefs, as designed. Nothing failed otherwise.
- **Reading:** the code holds its budget at 100 concurrent users on one process; 200 needs more than one process (Vercel scales instances; staging will show where). No budget was changed.

## 100 users

| Endpoint | Calls | p50 (ms) | p95 (ms) | p99 (ms) | max (ms) | Errors | Result |
|---|---|---|---|---|---|---|---|
| Admin: command centre | 568 | 100.4 | 191.1 | 319.9 | 420.4 | 0% | PASS |
| Doctor: chart (first page) | 1250 | 34.8 | 91.6 | 145.4 | 551.8 | 0% | PASS |
| Doctor: chart (next page) | 475 | 32.6 | 92.5 | 179.8 | 402.3 | 0% | PASS |
| Doctor: ED board | 502 | 34.7 | 107.7 | 146.7 | 267.1 | 0% | PASS |
| Doctor: timeline | 734 | 39.9 | 104.6 | 185.9 | 242.9 | 0% | PASS |
| Doctor: visit brief (AI) | 267 | 150.3 | 263.2 | 324.4 | 634.3 | 0% | PASS |
| Doctor: workspace | 1184 | 33.3 | 93.3 | 144.7 | 409.4 | 0% | PASS |
| Front desk: check-in desk | 866 | 18.9 | 53.6 | 86.2 | 175.8 | 0% | PASS |
| Front desk: patient search | 1190 | 63 | 160.6 | 271.7 | 417.2 | 0% | PASS |
| Front desk: today's appointments | 888 | 39.4 | 92 | 147.4 | 311.5 | 0% | PASS |
| Nurse: chart (first page) | 788 | 35.5 | 88.4 | 137.7 | 388.4 | 0% | PASS |
| Nurse: medication round | 2297 | 47.9 | 111.2 | 189.8 | 373.7 | 0% | PASS |
| Nurse: record vitals (write) | 713 | 23.6 | 60.4 | 123 | 306.7 | 0% | PASS |
| Patient: doctor directory | 605 | 21.5 | 61.2 | 136.7 | 264.5 | 0% | PASS |
| Patient: facts to confirm | 595 | 14.9 | 45.9 | 97 | 185.2 | 0% | PASS |
| Patient: home | 1190 | 29.3 | 82.1 | 151.8 | 344.1 | 0% | PASS |
| Patient: household | 563 | 13.8 | 38.6 | 65.7 | 118.9 | 0% | PASS |

## 200 users

| Endpoint | Calls | p50 (ms) | p95 (ms) | p99 (ms) | max (ms) | Errors | Result |
|---|---|---|---|---|---|---|---|
| Admin: command centre | 1001 | 319.5 | 1000.5 | 1373.4 | 1674.1 | 0% | **FAIL** |
| Doctor: chart (first page) | 2152 | 157.8 | 976.2 | 1566.1 | 2013.4 | 0% | **FAIL** |
| Doctor: chart (next page) | 866 | 202.6 | 1186.5 | 1921.7 | 2055.7 | 0% | **FAIL** |
| Doctor: ED board | 871 | 209.9 | 741.3 | 984.1 | 1231.6 | 0% | **FAIL** |
| Doctor: timeline | 1249 | 182.2 | 1243.9 | 1926.3 | 2255.8 | 0% | **FAIL** |
| Doctor: visit brief (AI) | 401 | 832.6 | 4590.6 | 5717.2 | 7112.7 | 0.7% (429×3) | **FAIL** |
| Doctor: workspace | 2125 | 179.1 | 750 | 1132.5 | 1397.1 | 0% | **FAIL** |
| Front desk: check-in desk | 1571 | 108.8 | 752.5 | 1153.9 | 1407.7 | 0% | **FAIL** |
| Front desk: patient search | 1992 | 459.1 | 1189.8 | 1553.1 | 1758 | 0% | **FAIL** |
| Front desk: today's appointments | 1576 | 177.8 | 713.7 | 1092.3 | 1359 | 0% | **FAIL** |
| Nurse: chart (first page) | 1346 | 174.9 | 994.7 | 1538.1 | 2089.3 | 0% | **FAIL** |
| Nurse: medication round | 4116 | 216.2 | 781.9 | 1088.8 | 1377.3 | 0% | **FAIL** |
| Nurse: record vitals (write) | 1374 | 126.6 | 809.1 | 1266.4 | 1524.6 | 0% | **FAIL** |
| Patient: doctor directory | 1109 | 126.7 | 882.1 | 1403.2 | 1554.8 | 0% | **FAIL** |
| Patient: facts to confirm | 1036 | 88.1 | 607.1 | 982.1 | 1130.7 | 0% | **FAIL** |
| Patient: home | 2142 | 165.1 | 1020.2 | 1605.1 | 1836.3 | 0% | **FAIL** |
| Patient: household | 1090 | 93.8 | 624.8 | 977 | 1208 | 0% | **FAIL** |

