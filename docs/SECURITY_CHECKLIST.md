# Security checklist: OWASP ASVS 4.0.3, level 2

RAG Phase 7 (2026-12-01); authentication and sessions updated in RAG Phase 7b (2026-12-02). Each row is an ASVS requirement, or a run of adjacent requirements that share one status and one piece of evidence (the IDs are listed). **Pass** means a gate, test or file shows it. **Fail** means it isn't met or isn't shown; each fail has an owner and a date. **N/A** means the application doesn't have the feature the requirement is about.

Where there was no evidence, the row is a fail, not a pass. Gates run in `npm run verify:all`; tests run in `npm test`; CI steps are in `.github/workflows/ci.yml`.

## Summary

| Status | Rows |
|---|---|
| Pass | 66 |
| Fail | 5 |
| N/A | 7 |

RAG Phase 7b fixed every fail in authentication, session management and access control (V2, V3, V4): password length and breached passwords, change notifications, scrypt parameters, an authenticator app as a second factor, idle and absolute session timeouts, and a list of one's own sessions. Each is proven by `verify-postgres-auth-asvs` (A1–A6) and the unit tests named in its row. **Every fail left must be fixed before real patient data**: it is one blocking item in `docs/PRE_LAUNCH_CHECKLIST.md` (item 8).

## Every fail, with its owner

Every fail left **must be fixed before real patient data** (`docs/PRE_LAUNCH_CHECKLIST.md`, item 8).

| ASVS | Gap | Owner | By |
|---|---|---|---|
| V7.3.3–V7.3.4 | No tamper-evident central log store: logs stay in the platform's own output | Platform team | 2027-03-31; must be fixed before real patient data |
| V8.1.1 | No server-side cache-control audit for every page with personal data (API routes and signed-in pages are `no-store`; static pages aren't audited per route) | Engineering lead | 2027-01-31; must be fixed before real patient data |
| V10.3.2 | Dependencies are audited in CI, but there's no software bill of materials or signature check | Platform team | 2027-03-31; must be fixed before real patient data |
| V12.4.2 | Uploaded files aren't scanned for malware (T-R23, deferred) | Security lead | 2027-03-31; must be fixed before real patient data |
| V14.2.4 | Prisma 6's config tooling carries 4 high advisories, waived until the Prisma 7 migration (`security/audit-waivers.json`) | Engineering lead | 2027-03-01; must be fixed before real patient data |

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
| V2.1.1 | Passwords at least 12 characters | Pass | `src/lib/auth/passwordPolicy.ts` at every place a password is set (registration, change, reset, coming of age); `passwordPolicy.test.ts`; `verify-postgres-auth-asvs` A1 (RAG Phase 7b) |
| V2.1.2–V2.1.6, V2.1.8–V2.1.12 | Long passwords allowed, no truncation, changing a password needs the current one, no composition rules | Pass | `src/app/api/scholar-auth/password/change/route.ts`, `reset/route.ts` |
| V2.1.7 | Breached-password check | Pass | Corrected 2026-12-04 (security wave 1): the earlier list had a few hundred entries, short of a breached-password corpus. New passwords are now checked against the 100,000 most used breached passwords (NCSC list, bundled; no password leaves the server: `src/lib/auth/breachedPasswords.ts`), plus the local variants, email and name rules; `breachedPasswords.test.ts`, `passwordPolicy.test.ts`, `verify-postgres-auth-asvs` A1 |
| V2.2.1 | Anti-automation on sign-in | Pass | Corrected 2026-12-04 (security wave 1): limits were held in each server's memory, so N instances allowed N times the limit. Counters now live in the database, shared by every instance and failing closed (`src/lib/auth/rateLimit.ts`); per address and per account; sign-in lockout with backoff (5th failure, 1 to 60 minutes) and password-spray detection (`src/lib/auth/signInLockout.ts`); `verify-postgres-shared-rate-limits` S1–S5, `verify-postgres-route-rate-limits` L4 |
| V2.2.2 | Weak authenticators (SMS) only as a second factor | N/A | SMS is used for phone verification and codes, not as a password substitute for staff |
| V2.2.3 | Notify the user after authentication-detail changes | Pass | An email after a password change or reset, an authenticator added or removed, a session ended (`src/lib/auth/credentialNotice.ts`); no secret in it; `verify-postgres-auth-asvs` A6. New-device sign-in alerts are a recorded improvement |
| V2.3.1–V2.3.3 | Initial passwords random, single-use, expiring | Pass | Password reset tokens (`src/lib/auth/passwordReset.ts`) |
| V2.4.1–V2.4.5 | Credential storage with an approved KDF and parameters | Pass | scrypt N=2^15, r=8, p=3 (OWASP's minimum equivalent), a 128-bit salt, a 512-bit key, parameters written into each hash; older hashes replaced at the next sign-in (`src/lib/auth/password.ts`); `passwordPolicy.test.ts`, `verify-postgres-auth-asvs` A2 |
| V2.5.1–V2.5.7 | Recovery doesn't reveal the password; no secret questions | Pass | `src/app/api/scholar-auth/password/forgot/route.ts` (rate-limited, no account enumeration) Security wave 2: one-use recovery codes for the second factor (shown once, HMACs only), and an admin-assisted reset needing two hospital admins or the platform's guarded path (`verify-postgres-mfa-all-readers` A3, A4). |
| V2.7, V2.8 | Out-of-band and one-time verifiers (as MFA) | Pass | An authenticator app (TOTP, RFC 6238) as a second sign-in factor: a code once per step, ±1 step drift, rate-limited, the secret encrypted at rest and shown once, removal needs password and code (`src/lib/auth/totp.ts`, `/api/scholar-auth/mfa`, `/api/account/mfa`); `totp.test.ts` (RFC vectors), `verify-postgres-auth-asvs` A5. Not yet required for any role (a policy decision); step-up still uses sign-in recency Security wave 2: required for every role that can read patient records (computed from the permission table), with passkeys as an alternative and a registered ward tablet as the factor on that tablet only (`verify-postgres-mfa-all-readers` A1, A2, A5). |
| V2.9 | Cryptographic authenticators | Pass | Security wave 2: passkeys and security keys (WebAuthn, user verification required, one-use challenges, sign-counter clone check) for staff sign-in and console owners (`src/lib/auth/staffPasskeys.ts`, `src/lib/platform/passkeys.ts`; `verify-postgres-mfa-all-readers` A2, `verify-postgres-single-owner`) |
| V2.10.1–V2.10.4 | Service authentication: no default or hard-coded credentials | Pass | Secret scan of the tree and history (`npm run security:secrets`, CI) |

## V3 Session management

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V3.1.1 | No session tokens in URLs | Pass | Cookie only (`src/lib/auth/session.ts`) |
| V3.2.1–V3.2.3 | New token at sign-in; enough entropy; stored safely | Pass | HMAC-signed, httpOnly cookie carrying a 256-bit random session id; only its sha-256 is stored (`src/lib/auth/session.ts`, `UserSession`) |
| V3.3.1 | Sign-out invalidates the session | Pass | Token version (`src/lib/auth/authorize/sessionControl.ts`); `docs/security/session-security.md` |
| V3.3.2 | Re-authentication or idle timeout | Pass | 30 minutes idle, 12 hours absolute, checked against a session row on every request (`src/lib/auth/session.ts`); `verify-postgres-auth-asvs` A4. **Recorded exception (decision 2c): registered ward tablets.** A nurse's session on a registered, active ward device of their facility locks after 5 minutes idle instead of ending at 30, is unlocked with the nurse's own password (or authenticator code), and still ends at 12 hours (`src/lib/hospital/offline/screenLock.ts`, `src/components/ward/WardApp.tsx`; `verify-postgres-ward-lock` W1–W6). Reason: a shared ward tablet is handed between nurses through a shift; ending the session at 30 minutes idle would force full sign-ins mid-round and push nurses to work around it, while a 5-minute lock protects an unattended tablet sooner than 30 minutes would. Every other device keeps 30 minutes idle and 12 hours **Decision 3c (offline unlock):** with no network the tablet checks the nurse's password itself, against a verifier it derived (scrypt N = 2^15, r = 8, p = 3, at least the server's; a per-device salt issued after an online password check; the server stores and returns no hash). Only within the facility's offline limit; 5 wrong tries and it stays locked until online; a password change, sign-out everywhere, revocation, a locked account or a revoked tablet ends it at the next sync (`src/lib/ward/offlineUnlock.ts`, `verify-postgres-ward-offline-unlock` O1–O6, the offline journey in `e2e/offline-ward.spec.ts`). The verifier gates the screen; the queued records stay encrypted under the tablet's own key either way. |
| V3.3.3 | Terminate all sessions after a password change | Pass | Token-version bump on password change (`sessionControl.ts`) |
| V3.3.4 | Users can see and sign out of their active sessions | Pass | `/api/account/sessions`: one's own live sessions (device, signed in, last active, this one), end one or every other after re-entering the password (`src/lib/auth/sessions.ts`); `verify-postgres-auth-asvs` A3. A settings screen over it is a recorded improvement |
| V3.4.1–V3.4.5 | Cookie attributes: Secure, HttpOnly, SameSite, host prefix, path | Pass | `src/lib/auth/session.ts` (httpOnly, secure in production, SameSite=Lax) |
| V3.5.1–V3.5.3 | Token-based sessions | N/A | No bearer tokens to browsers |
| V3.7.1 | Full session or re-authentication before sensitive actions | Pass | A fresh authenticator code (not just a recent sign-in) for every dangerous console action, one's own sign-in details (decision 2b), privilege grants and the integration-key rules: `integration.configure`, `integration.enable` and `integration.approveProduction` (decision 3d; recorded as what "integration-key rules" means in RAG plan §13.8 C). Claims and the other engine rules keep sign-in recency. The console's two-person rule. Gates: `verify-postgres-step-up`, `verify-postgres-step-up-engine`. |

## V4 Access control

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V4.1.1–V4.1.5 | Enforced server-side; least privilege; deny by default | Pass | Corrected 2026-12-04 (security wave 1): platform administrators held clinical read permissions. They hold none now and are refused at facility resolution (`CLINICAL_READ_PERMISSIONS`, `src/lib/auth/permissions.ts`, `tenantContext.ts`; `verify-postgres-platform-admin-clinical`); a platform read of one record goes only through audited, time-boxed break-glass (`verify-postgres-platform-break-glass`). Database: row-level security on every table, deny by default (`verify-postgres-public-api-roles`). `src/lib/rag/access.ts`; `verify-postgres-rag-leaks`, `verify-postgres-person-leaks`, `verify-postgres-proxy-leaks` |
| V4.2.1 | Protection against IDOR | Pass | Corrected 2026-12-04 (security wave 1): household and consent codes accepted unlimited guesses. Now 5 wrong tries void a code, plus per-person and per-address limits (`verify-postgres-household-code-attempts` H1–H5). Person-level reads through the resolver; leak gates; mutation score 16/16 (`docs/MUTATION_REPORT.md`) Security wave 2: every patient route is swept with another person's objects (`verify-postgres-patient-route-sweep`), every hospital route by the tenancy sweep, and `routeCoverage.test.ts` places every route family. |
| V4.2.2 | CSRF protection | Pass | SameSite=Lax session cookie; JSON-only state-changing APIs |
| V4.3.1–V4.3.3 | Administrative interfaces need extra protection | Pass | Platform-only permissions (`platform:*`, `isPlatformAdmin`); audited (`verify-postgres-ai-languages` G6) |

## V5 Validation, sanitisation and encoding

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V5.1.1–V5.1.5 | Input validation, allow-lists, strict schemas | Pass | Strict request schemas; `verify-postgres-ai-ask` (unknown key 400, body over 16 KB 413) |
| V5.2.1–V5.2.8 | Sanitisation: HTML, templates, SSRF, SVG, markdown | Pass | Knowledge ingestion drops scripts (`verify-postgres-knowledge-ingest`); hidden characters stripped (`src/lib/rag/sanitize.ts`); no links in AI answers (`verify-postgres-ai-injection` J2) |
| V5.3.1–V5.3.10 | Output encoding; injection (SQL, OS, LDAP, XPath) | Pass | Corrected 2026-12-04 (security wave 1): a few raw queries built SQL text from values. Every value is now bound; enum values are checked and cast, identifiers come from allow-lists (`src/lib/sqlSafe.ts`), and lint bans `$queryRawUnsafe`/`$executeRawUnsafe` and string-built SQL (`rawSqlBan.test.ts`, `rawEnums.test.ts`). React escaping; strict CSP (`verify-postgres-http-security-headers` H2, H3) |
| V5.4.1–V5.4.3 | Memory safety | N/A | Managed runtime |
| V5.5.1–V5.5.4 | Deserialisation | Pass | JSON only; no object deserialisation of untrusted input |

## V6 Stored cryptography

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V6.1.1–V6.1.3 | Regulated data encrypted at rest | Pass | AI question and answer text AES-256-GCM (`src/lib/rag/textCrypto.ts`); insurance card numbers encrypted; no full Aadhaar stored |
| V6.2.1–V6.2.8 | Approved algorithms, random IVs, no ECB | Pass | AES-256-GCM with random IVs and a fixed 16-byte tag; security wave 2: every encrypted field bound to its row (table, column, id) as associated data, with a resumable re-binding tool (`src/lib/crypto/field.ts`; `verify-postgres-field-aad` F1–F4) |
| V6.3.1–V6.3.3 | Secure random numbers | Pass | `node:crypto` randomBytes / randomUUID |
| V6.4.1–V6.4.2 | Secrets management; keys not in code | Pass | Corrected 2026-12-04 (security wave 1): a test billing provider's built-in secret could be reached in production, and the Scan and Share QR secret fell back to a constant. Test providers are refused in production (`verify-postgres-billing-test-providers`); `SCAN_SHARE_QR_SECRET` is required (`qrSecret.test.ts`); one HKDF-derived key per purpose and a separate `STORAGE_SIGNING_KEY` (`src/lib/auth/keys.ts`, `keys.test.ts`). Environment only; secret scan (CI). KMS-held keys: pre-launch checklist Security wave 2: signing keys versioned with a rotation window and `npm run keys:rotate:check` (`verify-postgres-key-rotation`). |

## V7 Error handling and logging

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V7.1.1–V7.1.4 | No credentials, session tokens or personal data in logs | Pass | `src/lib/safeLog.ts`; `verify-postgres-phi-logs` P1–P3 and the CI canary scan (`scripts/scan-phi-canaries.ts`) |
| V7.2.1–V7.2.2 | Authentication and access-control decisions logged | Pass | Audit events (`src/lib/auth/audit.ts`); the person's access log (`verify-postgres-ai-pharmacy-access` F8) |
| V7.3.1 | Log injection prevented | Pass | Structured audit rows; no user text in log lines (`safeLog.ts`) |
| V7.3.3–V7.3.4 | Logs protected and time-synchronised in a central store | **Fail** | Part done 2026-12-04 (security wave 1): the audit trail, the person access log and the record-access log are append-only in the database, and the app role has no DDL (`verify-postgres-append-only-audit` A1–A4). Still open: a hash-chained export to a write-once store. See the fails table |
| V7.4.1–V7.4.3 | A generic error message; last-resort handler | Pass | `withApiErrors` ("Internal error."), `verify-postgres-phi-logs` P2 |

## V8 Data protection

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V8.1.1 | No sensitive data in server caches | **Fail** | See the fails table |
| V8.1.2–V8.1.6 | Cached data protected; minimum data; backups | Pass | AI caches hold no text (`verify-postgres-ai-cache` C2); no patient-data cache (C1) |
| V8.2.1–V8.2.3 | Client side: no sensitive data in browser storage after sign-out | Pass | `e2e/cache-privacy.spec.ts`, `verify-postgres-cache-privacy` |
| V8.3.1–V8.3.8 | Sensitive data out of URLs; consent; deletion; retention | Pass | Corrected 2026-12-04 (security wave 1): failed object deletions were ignored and a restore could bring erased accounts back. Erased objects are now queued, retried and alerted; a deletion ledger re-applies erasures after a restore (`verify-postgres-erasure-ledger` L1–L3; `docs/BACKUP_AND_RECOVERY.md` §5a). The person's consents; account closure and its 30-day grace (`verify-postgres-ai-retention` R1–R8); AI text retention (`verify-postgres-ai-ask`) Security wave 2: the erasure-ledger export holds no personal data and a real test restore replays it (`verify-postgres-erasure-restore`). |

## V9 Communication

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V9.1.1–V9.1.3 | TLS for all client connections; HSTS | Pass | HSTS two years with subdomains (`verify-postgres-http-security-headers` H1); hosting terminates TLS |
| V9.2.1–V9.2.5 | Server-to-server TLS | Pass | External providers over HTTPS only (Anthropic, Resend, Razorpay) |

## V10 Malicious code

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V10.2.1–V10.2.6 | No back doors, time bombs or phone-home code | Pass | Code review; dependency audit (CI) Security wave 2: semgrep, gitleaks over the full history and osv-scanner in CI, every finding triaged (`security/static-waivers.json`). |
| V10.3.1 | Auto-updates signed and secure | N/A | No auto-update mechanism |
| V10.3.2 | Integrity of third-party components | **Fail** | See the fails table |
| V10.3.3 | Protection from subdomain takeover | N/A | No custom subdomains configured by the application |

## V11 Business logic

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V11.1.1–V11.1.8 | Sequential flows; limits; anti-automation; anomaly alerts | Pass | Corrected 2026-12-04 (security wave 1): claim and consent codes had no attempt limit. Now voided after 5 tries (`verify-postgres-household-code-attempts`); limits shared across instances (`verify-postgres-shared-rate-limits`); staff record-access alerts: volume, after hours, own household (`verify-postgres-record-access`). Rate limits (`verify-postgres-route-rate-limits`); the AI's per-user and per-person budgets (`verify-postgres-ai-person-token-budget`); token-budget alerts |

## V12 Files and resources

| ASVS | Requirement | Status | Evidence |
|---|---|---|---|
| V12.1.1–V12.1.3 | Size limits; compressed-file limits | Pass | Upload size limits (documents and knowledge pipelines); `verify-postgres-scanned-pdf` |
| V12.2.1 | File content matches its type | Pass | Declared type checked against content (`src/lib/knowledge/formats.ts`, the document pipeline) |
| V12.3.1–V12.3.6 | No path traversal; no remote file inclusion | Pass | Storage references generated by the server; never user paths |
| V12.4.1 | Files stored outside the web root | Pass | The storage adapter |
| V12.4.2 | Malware scan of uploads | **Fail** | See the fails table |
| V12.5.1–V12.5.2 | The web tier serves only allowed file types | Pass | Next.js static assets only |
| V12.6.1 | SSRF: allow-list of outbound destinations | Pass | Corrected 2026-12-04 (security wave 2): the interoperability base URL was configurable with no host check. Every server-side request now goes through one helper: https only, an allow-list per integration, DNS answers checked against private, loopback, link-local and metadata ranges, no redirects; the control plane refuses an internal base URL (`src/lib/net/outbound.ts`; `outbound.test.ts`, `verify-postgres-outbound-addresses` O1–O4) |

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
| V14.2.1–V14.2.3 | Components up to date; unused components removed | Pass | `npm run security:audit` in CI (0 critical; Next.js 16.4.6, pdf.js 6, sharp 0.35) Security wave 2: osv-scanner on the lockfile in CI; effect and tar lifted to their fixed versions by npm overrides. 2026-12-06: tar to 8.1.3 (GHSA-9239-v992-p74f and every earlier tar advisory are fixed only in 8; Capacitor's CLI extracts its templates with it unchanged), so the tar and @capacitor/cli waivers are removed. |
| V14.2.4 | No component with known high vulnerabilities | **Fail** | See the fails table |
| V14.3.1–V14.3.3 | No debug modes, framework versions or stack traces exposed | Pass | Generic errors (`withApiErrors`); production build |
| V14.4.1–V14.4.7 | HTTP security headers: content type, CSP, X-Content-Type-Options, Referrer-Policy, frame-ancestors, HSTS | Pass | `src/proxy.ts`, `next.config.ts`; `verify-postgres-http-security-headers` H1–H4. Recorded (RAG Phase 7b): `style-src` keeps `'unsafe-inline'`; removing it is not contained: framer-motion renders initial state as `style` attributes in server HTML (24 files), recharts draws SVG with `style` attributes, and 25 literal `style` props across 14 files. The contained next step is `style-src-elem 'self' 'nonce-…'` with `style-src-attr 'unsafe-inline'` (owner: engineering lead, 2027-02-15) |
| V14.5.1–V14.5.4 | Request validation: methods, Origin, CORS | Pass | No CORS headers (same-origin only); per-method handlers |
