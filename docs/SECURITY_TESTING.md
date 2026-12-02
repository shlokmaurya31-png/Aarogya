# Security testing

RAG Phase 8a. What is tested automatically, how, and what each finding was decided to be. The application-level checks (ASVS) are in [SECURITY_CHECKLIST.md](SECURITY_CHECKLIST.md); this file covers the scanner and the tests around it.

## OWASP ZAP baseline

**What:** ZAP's baseline scan (the official `ghcr.io/zaproxy/zaproxy:stable` image, `zap-baseline.py`) against the **production build** on synthetic data. Passive only: it spiders for two minutes and reads every response (headers, cookies, content); it never sends attacks.

**Where:** `npm run zap:baseline` locally (Docker; `DATABASE_URL` must be on localhost and seeded), and the **ZAP baseline** job in CI on every pull request into `main` (migrate and seed a throwaway database, build, scan; the HTML and JSON reports are uploaded as an artifact).

**Triage:** every alert at Low or above must be in `security/zap-triage.json`, keyed `<rule id>:<alert name>`, as ACCEPTED or FALSE_POSITIVE with a reason and an owner. An untriaged alert fails the scan, and so does an alert marked FIXED that comes back. Informational alerts are listed, not triaged.

### Findings (first run, 2026-12-02)

| Rule | Alert | Risk | Decision |
|---|---|---|---|
| 10037 | Server leaks `X-Powered-By` | Low | **Fixed**: `poweredByHeader: false` |
| 90004 | Cross-Origin-Resource-Policy missing | Low | **Fixed**: `same-origin` on every response |
| 90004 | Cross-Origin-Opener-Policy not `same-origin` | Low | **Accepted**: `same-origin-allow-popups`, so a hospital's payment checkout can open its bank or UPI popup; other origins still get no handle on our windows |
| 90004 | Cross-Origin-Embedder-Policy missing | Low | **Accepted**: `require-corp` would block the payment checkout's frame and script; nothing in the app needs cross-origin isolation |
| 10055 | CSP allows inline styles | Medium | **Accepted**: React style attributes need it; scripts stay nonce-only with `strict-dynamic`, no inline script, `frame-ancestors 'none'`, `object-src 'none'` |
| 10109, 10049 | Modern web application; storable/cacheable content | Informational | Listed. Signed-in responses are `private, no-store` already |

No High alert. After the fixes: 7 alert kinds (1 Medium and 2 Low, all accepted; 4 Informational) across 17 URLs.

### What the baseline does not cover

- **Signed-in pages.** The spider starts unauthenticated, so it sees the public pages and the sign-in pages. The signed-in surface is covered by the gates (tenancy sweep, leak canaries, the console's canary crawl, ASVS checks) rather than the scanner.
- **Active attacks** (injection, traversal, fuzzing). An active scan and a manual penetration test, by someone outside the team, against **staging**, before launch ([PRE_LAUNCH_CHECKLIST.md](PRE_LAUNCH_CHECKLIST.md) item 35). Never against production, never with real data.

## Around it

- `npm audit` in the Lint job, with waivers in `security/audit-waivers.json` (each has an owner and a review date).
- The gates: tenancy sweep, leak and injection canaries, the platform console's canary crawl, authorization engine, step-up and session gates (`npm run verify:all`).
- The patient-data canary scan of every gate's output in CI (`scripts/scan-phi-canaries.ts`).
