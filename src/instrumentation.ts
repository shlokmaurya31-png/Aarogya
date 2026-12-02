/**
 * Runs once when a server instance starts, before it serves requests.
 * Refuses to boot with configuration that would be unsafe for real people
 * (see src/lib/email/guard.ts).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { assertEmailProviderAllowed } = await import("./lib/email/guard");
    assertEmailProviderAllowed();
    // RAG Phase 8b, decision 2a: a production deployment needs its own authenticator key (never the development one).
    if (process.env.VERCEL_ENV === "production") {
      const { currentMfaKeyVersion, mfaKeyFor } = await import("./lib/auth/mfaKeys");
      mfaKeyFor(currentMfaKeyVersion());
    }
  }
}
