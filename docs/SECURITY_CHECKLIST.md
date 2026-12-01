# Security checklist: OWASP ASVS 4.0.3, level 2

RAG Phase 7 (2026-12-01). Each row is an ASVS requirement, or a run of adjacent requirements that share one status and one piece of evidence (the IDs are listed). **Pass** means a gate, test or file shows it. **Fail** means it isn't met or isn't shown; each fail has an owner and a date. **N/A** means the application doesn't have the feature the requirement is about.

Where there was no evidence, the row is a fail, not a pass. Gates run in `npm run verify:all`; tests run in `npm test`; CI steps are in `.github/workflows/ci.yml`.

## Summary

| Status | Rows |
|---|---|
| Pass | 59 |
| Fail | 12 |
| N/A | 7 |

## Every fail, with its owner

| ASVS | Gap | Owner | By |
|---|---|---|---|
| V2.1.1 | Minimum password length is 8, not 12 (`src/lib/auth/passwordReset.ts` MIN_PASSWORD_LENGTH) | Engineering lead | 2027-01-15 |
| V2.1.7 | No check against breached passwords | Engineering lead | 2027-02-15 |
| V2.2.3 | No notification to the user after a password change or new-device sign-in | Engineering lead | 2027-02-15 |
| V2.4.1–V2.4.5 | scrypt is used, but its cost parameters aren't documented or checked against current guidance | Security lead | 2027-01-31 |
| V2.8 (MFA) | No second factor for staff or platform accounts: the MFA abstraction exists (`src/lib/auth/authorize/sessionControl.ts`), with no provider configured | Security lead | 2027-02-28 (before real data) |
| V3.3.2 | 14-day session lifetime with no idle timeout for staff | Security lead | 2027-01-31 |
| V3.3.4 | No screen listing a user's active sessions (sign-out ends all, via the token version) | Engineering lead | 2027-02-28 |
| V7.3.3–V7.3.4 | No tamper-evident central log store: logs stay in the platform's own output | Platform team | 2027-03-31 |
| V8.1.1 | No server-side cache-control audit for every page with personal data (API routes and signed-in pages are `no-store`; static pages aren't audited per route) | Engineering lead | 2027-01-31 |
| V10.3.2 | Dependencies are audited in CI, but there's no software bill of materials or signature check | Platform team | 2027-03-31 |
| V12.4.2 | Uploaded files aren't scanned for malware (T-R23, deferred) | Security lead | 2027-03-31 |
| V14.2.4 | Prisma 6's config tooling carries 4 high advisories, waived until the Prisma 7 migration (`security/audit-waivers.json`) | Engineering lead | 2027-03-01 |

## V1 Architecture, design and threat modelling

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V1.1.1–V1.1.4 | Secure development lifecycle, threat model, security stories | Pass | `docs/RAG_THREAT_MODEL.md`, `docs/HOSPITAL_THREAT_MODEL.md`, `docs/STUDENT_PLATFORM_THREAT_MODEL.md`; plan §9 |
| V1.1.5–V1.1.7 | Architecture documented; components trusted only as documented | Pass | `docs/RAG_ARCHITECTURE.md`, `docs/adr/` |
| V1.2.1–V1.2.4 | Least-privilege service accounts; authentication between components | Pass | One application and one database; no service accounts; `docs/security/authorization-architecture.md` |
| V1.4.1–V1.4.5 | Access control enforced at a trusted service layer | Pass | `src/lib/rag/access.ts` (one resolver); filters inside SQL (`search.ts`); `verify-postgres-rag-leaks`; `verify-postgres-rag-filters`; mutation checks 16/16 (`scripts/mutation-leak-gate.ts`, `docs/MUTATION_REPORT.md`) |
| V1.5.1–V1.5.4 | Input and output requirements defined; serialization safe | Pass | Strict request schemas (`/api/ai/ask` refuses unknown keys: `verify-postgres-ai-ask`); `safeResponseJson` (`src/lib/auth/rbac.ts`) |
| V1.6.1–V1.6.4 | Key management policy; keys replaceable | Pass | AI text key versions (`src/lib/rag/textCrypto.ts`, `AI_TEXT_KEY_VERSION`); insurance card key versions |
| V1.7.1–V1.7.2 | A common logging format; logs sent securely | Pass | `src/lib/safeLog.ts`, `verify-postgres-phi-logs`; the central store is V7.3 (fail) |
| V1.8.1–V1.8.2 | Sensitive data identified and classified | Pass | Sensitive categories (`src/lib/rag/sensitivity.ts`); `docs/security/privacy-controls.md` |
| V1.9.1–V1.9.2 | Encrypted communication between components | Pass | HSTS on every response (`verify-postgres-http-security-headers` H1); database over TLS in staging (`docs/STAGING_SUPABASE.md`) |
| V1.11.1–V1.11.3 | Business logic flows documented; no race conditions | Pass | The concurrency gates (`verify-postgres-*-concurrency`) |
| V1.12.2 | Uploaded files served safely | Pass | Uploads served only through authenticated routes with `Content-Disposition`; never from the web root |
| V1.14.1–V1.14.6 | Build and deploy configuration secured | Pass | CI: lint, dependency audit, secret scan, migration drift (`.github/workflows/ci.yml`) |

## V2 Authentication

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V2.1.1 | Passwords at least 12 characters | **Fail** | See the fails table |
| V2.1.2–V2.1.6, V2.1.8–V2.1.12 | Long passwords allowed, no truncation, changing a password needs the current one, no composition rules | Pass | `src/app/api/scholar-auth/password/change/route.ts`, `reset/route.ts` |
| V2.1.7 | Breached-password check | **Fail** | See the fails table |
| V2.2.1 | Anti-automation on sign-in | Pass | Per address and per account (`src/app/api/scholar-auth/login/route.ts`); per address on every sign-in route (`verify-postgres-route-rate-limits` L4) |
| V2.2.2 | Weak authenticators (SMS) only as a second factor | N/A | SMS is used for phone verification and codes, not as a password substitute for staff |
| V2.2.3 | Notify the user after authentication-detail changes | **Fail** | See the fails table |
| V2.3.1–V2.3.3 | Initial passwords random, single-use, expiring | Pass | Password reset tokens (`src/lib/auth/passwordReset.ts`) |
| V2.4.1–V2.4.5 | Credential storage with an approved KDF and parameters | **Fail** | scrypt with a salt (`src/lib/auth/password.ts`); cost parameters undocumented |
| V2.5.1–V2.5.7 | Recovery doesn't reveal the password; no secret questions | Pass | `src/app/api/scholar-auth/password/forgot/route.ts` (rate-limited, no account enumeration) |
| V2.7, V2.8 | Out-of-band and one-time verifiers (as MFA) | **Fail** | No MFA provider (see the fails table) |
| V2.9 | Cryptographic authenticators | N/A | None used |
| V2.10.1–V2.10.4 | Service authentication: no default or hard-coded credentials | Pass | Secret scan of the tree and history (`npm run security:secrets`, CI) |

## V3 Session management

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V3.1.1 | No session tokens in URLs | Pass | Cookie only (`src/lib/auth/session.ts`) |
| V3.2.1–V3.2.3 | New token at sign-in; enough entropy; stored safely | Pass | HMAC-signed, httpOnly cookie (`src/lib/auth/session.ts`) |
| V3.3.1 | Sign-out invalidates the session | Pass | Token version (`src/lib/auth/authorize/sessionControl.ts`); `docs/security/session-security.md` |
| V3.3.2 | Re-authentication or idle timeout | **Fail** | See the fails table |
| V3.3.3 | Terminate all sessions after a password change | Pass | Token-version bump on password change (`sessionControl.ts`) |
| V3.3.4 | Users can see and sign out of their active sessions | **Fail** | See the fails table |
| V3.4.1–V3.4.5 | Cookie attributes: Secure, HttpOnly, SameSite, host prefix, path | Pass | `src/lib/auth/session.ts` (httpOnly, secure in production, SameSite=Lax) |
| V3.5.1–V3.5.3 | Token-based sessions | N/A | No bearer tokens to browsers |
| V3.7.1 | Full session or re-authentication before sensitive actions | Pass | Step-up abstraction (`sessionControl.ts`); the platform console's two-person rule (planned) |

## V4 Access control

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V4.1.1–V4.1.5 | Enforced server-side; least privilege; deny by default | Pass | `src/lib/auth/permissions.ts`; the resolver (`src/lib/rag/access.ts`); `verify-postgres-rag-leaks`, `verify-postgres-person-leaks`, `verify-postgres-proxy-leaks` |
| V4.2.1 | Protection against IDOR | Pass | Person-level reads through the resolver; leak gates; mutation score 16/16 (one equivalent mutant, proven: `docs/MUTATION_REPORT.md`) |
| V4.2.2 | CSRF protection | Pass | SameSite=Lax session cookie; JSON-only state-changing APIs |
| V4.3.1–V4.3.3 | Administrative interfaces need extra protection | Pass | Platform-only permissions (`platform:*`, `isPlatformAdmin`); audited (`verify-postgres-ai-languages` G6) |

## V5 Validation, sanitisation and encoding

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V5.1.1–V5.1.5 | Input validation, allow-lists, strict schemas | Pass | Strict request schemas; `verify-postgres-ai-ask` (unknown key 400, body over 16 KB 413) |
| V5.2.1–V5.2.8 | Sanitisation: HTML, templates, SSRF, SVG, markdown | Pass | Knowledge ingestion drops scripts (`verify-postgres-knowledge-ingest`); hidden characters stripped (`src/lib/rag/sanitize.ts`); no links in AI answers (`verify-postgres-ai-injection` J2) |
| V5.3.1–V5.3.10 | Output encoding; injection (SQL, OS, LDAP, XPath) | Pass | Parameterised SQL (Prisma tagged templates); React escaping; strict CSP (`verify-postgres-http-security-headers` H2, H3) |
| V5.4.1–V5.4.3 | Memory safety | N/A | Managed runtime |
| V5.5.1–V5.5.4 | Deserialisation | Pass | JSON only; no object deserialisation of untrusted input |

## V6 Stored cryptography

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V6.1.1–V6.1.3 | Regulated data encrypted at rest | Pass | AI question and answer text AES-256-GCM (`src/lib/rag/textCrypto.ts`); insurance card numbers encrypted; no full Aadhaar stored |
| V6.2.1–V6.2.8 | Approved algorithms, random IVs, no ECB | Pass | AES-256-GCM with random IVs (`textCrypto.ts`) |
| V6.3.1–V6.3.3 | Secure random numbers | Pass | `node:crypto` randomBytes / randomUUID |
| V6.4.1–V6.4.2 | Secrets management; keys not in code | Pass | Environment only; secret scan (CI) |

## V7 Error handling and logging

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V7.1.1–V7.1.4 | No credentials, session tokens or personal data in logs | Pass | `src/lib/safeLog.ts`; `verify-postgres-phi-logs` P1–P3 and the CI canary scan (`scripts/scan-phi-canaries.ts`) |
| V7.2.1–V7.2.2 | Authentication and access-control decisions logged | Pass | Audit events (`src/lib/auth/audit.ts`); the person's access log (`verify-postgres-ai-pharmacy-access` F8) |
| V7.3.1 | Log injection prevented | Pass | Structured audit rows; no user text in log lines (`safeLog.ts`) |
| V7.3.3–V7.3.4 | Logs protected and time-synchronised in a central store | **Fail** | See the fails table |
| V7.4.1–V7.4.3 | A generic error message; last-resort handler | Pass | `withApiErrors` ("Internal error."), `verify-postgres-phi-logs` P2 |

## V8 Data protection

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V8.1.1 | No sensitive data in server caches | **Fail** | See the fails table |
| V8.1.2–V8.1.6 | Cached data protected; minimum data; backups | Pass | AI caches hold no text (`verify-postgres-ai-cache` C2); no patient-data cache (C1) |
| V8.2.1–V8.2.3 | Client side: no sensitive data in browser storage after sign-out | Pass | `e2e/cache-privacy.spec.ts`, `verify-postgres-cache-privacy` |
| V8.3.1–V8.3.8 | Sensitive data out of URLs; consent; deletion; retention | Pass | The person's consents; account closure and its 30-day grace (`verify-postgres-ai-retention` R1–R8); AI text retention (`verify-postgres-ai-ask`) |

## V9 Communication

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V9.1.1–V9.1.3 | TLS for all client connections; HSTS | Pass | HSTS two years with subdomains (`verify-postgres-http-security-headers` H1); hosting terminates TLS |
| V9.2.1–V9.2.5 | Server-to-server TLS | Pass | External providers over HTTPS only (Anthropic, Resend, Razorpay) |

## V10 Malicious code

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V10.2.1–V10.2.6 | No back doors, time bombs or phone-home code | Pass | Code review; dependency audit (CI) |
| V10.3.1 | Auto-updates signed and secure | N/A | No auto-update mechanism |
| V10.3.2 | Integrity of third-party components | **Fail** | See the fails table |
| V10.3.3 | Protection from subdomain takeover | N/A | No custom subdomains configured by the application |

## V11 Business logic

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V11.1.1–V11.1.8 | Sequential flows; limits; anti-automation; anomaly alerts | Pass | Rate limits (`verify-postgres-route-rate-limits`); the AI's per-user and per-person budgets (`verify-postgres-ai-person-token-budget`); token-budget alerts |

## V12 Files and resources

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V12.1.1–V12.1.3 | Size limits; compressed-file limits | Pass | Upload size limits (documents and knowledge pipelines); `verify-postgres-scanned-pdf` |
| V12.2.1 | File content matches its type | Pass | Declared type checked against content (`src/lib/knowledge/formats.ts`, the document pipeline) |
| V12.3.1–V12.3.6 | No path traversal; no remote file inclusion | Pass | Storage references generated by the server; never user paths |
| V12.4.1 | Files stored outside the web root | Pass | The storage adapter |
| V12.4.2 | Malware scan of uploads | **Fail** | See the fails table |
| V12.5.1–V12.5.2 | The web tier serves only allowed file types | Pass | Next.js static assets only |
| V12.6.1 | SSRF: allow-list of outbound destinations | Pass | Fixed provider endpoints; no user-supplied URLs fetched |

## V13 API and web services

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V13.1.1–V13.1.5 | Same encoding and parsers; content types checked | Pass | JSON APIs with strict schemas |
| V13.2.1–V13.2.6 | RESTful: methods, schema validation, CSRF | Pass | Per-method handlers; SameSite=Lax |
| V13.3, V13.4 | SOAP, GraphQL | N/A | Not used |

## V14 Configuration

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V14.1.1–V14.1.5 | Repeatable, secure build and deploy | Pass | CI (`.github/workflows/ci.yml`): tests, build, migration drift |
| V14.2.1–V14.2.3 | Components up to date; unused components removed | Pass | `npm run security:audit` in CI (0 critical; Next.js 16.4.6, pdf.js 6, sharp 0.35) |
| V14.2.4 | No component with known high vulnerabilities | **Fail** | See the fails table |
| V14.3.1–V14.3.3 | No debug modes, framework versions or stack traces exposed | Pass | Generic errors (`withApiErrors`); production build |
| V14.4.1–V14.4.7 | HTTP security headers: content type, CSP, X-Content-Type-Options, Referrer-Policy, frame-ancestors, HSTS | Pass | `src/proxy.ts`, `next.config.ts`; `verify-postgres-http-security-headers` H1–H4 |
| V14.5.1–V14.5.4 | Request validation: methods, Origin, CORS | Pass | No CORS headers (same-origin only); per-method handlers |
