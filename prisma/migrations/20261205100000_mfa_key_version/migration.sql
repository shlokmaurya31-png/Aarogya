-- RAG Phase 8b, decision 2a: the MFA_ENCRYPTION_KEY version that sealed each authenticator secret. Additive; existing
-- rows stay NULL (the legacy AUTH_SECRET-derived key) until `npm run mfa:rekey` moves them. Nothing is guessed.
ALTER TABLE "User" ADD COLUMN "mfaTotpKeyVersion" INTEGER;
ALTER TABLE "User" ADD COLUMN "mfaTotpPendingKeyVersion" INTEGER;
