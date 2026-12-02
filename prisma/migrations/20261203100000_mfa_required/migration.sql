-- Decision 2a: when an account's role first had to have an authenticator (14 days to enrol from then). Additive.
ALTER TABLE "User" ADD COLUMN "mfaRequiredSince" TIMESTAMP(3);
