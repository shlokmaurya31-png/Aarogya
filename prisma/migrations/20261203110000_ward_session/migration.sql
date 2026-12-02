-- Decision 2c: a session bound to a registered ward tablet (screen lock after 5 minutes idle). Additive.
ALTER TABLE "UserSession" ADD COLUMN "wardDeviceId" TEXT;
