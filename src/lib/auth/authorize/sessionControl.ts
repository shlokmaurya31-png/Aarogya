import { prisma } from "@/lib/db";
import { NotFoundError } from "../rbac";
import { recordAuditEvent } from "../audit";

/**
 * Phase C4 — session revocation and the step-up / MFA abstraction.
 *
 * ════════════════════════════════════════════════════════════════════════════
 * WHY A COUNTER AND NOT A SESSION TABLE
 *
 * Aarogya sessions are stateless HMAC-signed cookies. That design is good — no
 * server lookup on every request, no session store to lose — but it has one
 * genuine weakness: an issued cookie is valid until it expires, and there is no
 * way to take it back.
 *
 * `User.tokenVersion` fixes that with the smallest possible change. Every
 * cookie carries the version it was minted at; `requireSession` refuses a
 * mismatch. Bumping the counter therefore invalidates every cookie that user
 * holds, instantly.
 *
 * That covers the revocations that actually matter: logout, password change,
 * role change, staff deactivation, administrative revoke, suspected compromise.
 *
 * RAG Phase 7b (OWASP ASVS V3.3.4): revoking ONE device while leaving others
 * signed in now uses per-session state, the UserSession table (session.ts,
 * src/lib/auth/sessions.ts); the counter stays the all-sessions switch.
 * ════════════════════════════════════════════════════════════════════════════
 */

/**
 * Revoke every session for a user by bumping their token version.
 *
 * Returns the new version. Idempotent in effect: calling it twice simply
 * invalidates twice.
 */
export async function revokeAllSessions(input: {
  userId: string;
  /** Who performed the revocation. Server-derived by the caller. */
  byUserId: string;
  reason: string;
  facilityId?: string | null;
}) {
  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { id: true, tokenVersion: true },
  });
  if (!user) throw new NotFoundError("User not found.");

  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { tokenVersion: { increment: 1 } },
    select: { tokenVersion: true },
  });
  // RAG Phase 7b (ASVS V3.3): every session row ends too (the list shows none of them as live).
  await prisma.userSession.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });

  await recordAuditEvent(
    "security.session.allRevoked",
    input.byUserId,
    {
      targetUserId: input.userId,
      reason: input.reason,
      newTokenVersion: updated.tokenVersion,
      // Self-revocation (logout everywhere) and administrative revocation are
      // materially different events; recording which it was matters.
      selfInitiated: input.byUserId === input.userId,
    },
    { facilityId: input.facilityId ?? undefined }
  );
  return { tokenVersion: updated.tokenVersion };
}

/**
 * Invalidate sessions after a credential change.
 *
 * Called on password change. A password change that leaves old sessions alive
 * gives a false sense of having locked an attacker out, which is worse than not
 * offering the feature.
 */
export async function invalidateSessionsOnCredentialChange(userId: string) {
  return revokeAllSessions({
    userId, byUserId: userId, reason: "Credentials changed.",
  });
}

/** Current token version, for minting a cookie at login. */
export async function currentTokenVersion(userId: string): Promise<number> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { tokenVersion: true } });
  return user?.tokenVersion ?? 0;
}

// ── Step-up authentication / MFA ────────────────────────────────────────────

/**
 * MFA provider states.
 *
 * There is no MFA provider in this deployment. The abstraction exists so that
 * step-up policy can be written and tested now, and a real provider can be
 * attached later without touching the authorization engine.
 *
 * CRITICAL: `VERIFIED` is never returned by the unconfigured provider. A mock
 * that reports success would make every step-up policy in the system a lie.
 */
export type MfaState =
  | "NOT_CONFIGURED"
  | "CONFIGURED"
  | "CHALLENGE_REQUIRED"
  | "VERIFIED"
  | "FAILED";

export interface MfaProvider {
  readonly name: string;
  status(userId: string): Promise<{ state: MfaState; message: string }>;
  challenge(userId: string): Promise<{ state: MfaState; message: string }>;
  verify(userId: string, response: string): Promise<{ state: MfaState; message: string }>;
}

/**
 * The only provider that exists. Every method reports NOT_CONFIGURED, and none
 * of them can return VERIFIED.
 *
 * Step-up therefore currently falls back to authentication RECENCY — the
 * session's `iat` — which is a real, enforceable control rather than a
 * pretend one. When a provider is attached, the engine's step-up branch is
 * where it plugs in.
 */
export const unconfiguredMfaProvider: MfaProvider = {
  name: "none",
  async status() {
    return {
      state: "NOT_CONFIGURED",
      message: "No MFA provider is configured for this deployment.",
    };
  },
  async challenge() {
    return {
      state: "NOT_CONFIGURED",
      message: "No MFA provider is configured; a challenge cannot be issued.",
    };
  },
  async verify() {
    return {
      state: "NOT_CONFIGURED",
      message: "No MFA provider is configured; nothing can be verified.",
    };
  },
};

/**
 * Decision 2b (after RAG Phase 7b): the real provider, the account's authenticator app (TOTP, src/lib/auth/totp.ts).
 * VERIFIED only for a current code from the account's own enrolled secret, accepted once (a replay, a wrong or old
 * code: FAILED); an account with no authenticator: NOT_CONFIGURED. There is no stub anywhere that reports success:
 * verification is the real computation against the stored secret.
 */
export const totpMfaProvider: MfaProvider = {
  name: "totp",
  async status(userId) {
    const u = await prisma.user.findUnique({ where: { id: userId }, select: { mfaEnabledAt: true } });
    return u?.mfaEnabledAt ? { state: "CONFIGURED", message: "An authenticator app is on for this account." } : { state: "NOT_CONFIGURED", message: "No authenticator app on this account." };
  },
  async challenge(userId) {
    const s = await this.status(userId);
    return s.state === "CONFIGURED" ? { state: "CHALLENGE_REQUIRED", message: "Enter the current code from your authenticator app." } : s;
  },
  async verify(userId, response) {
    const s = await this.status(userId);
    if (s.state !== "CONFIGURED") return s;
    const { verifyTotp } = await import("../totp");
    return (await verifyTotp(userId, String(response ?? "").replace(/\s+/g, "")))
      ? { state: "VERIFIED", message: "Verified." }
      : { state: "FAILED", message: "That code didn't work." };
  },
};

export function getMfaProvider(): MfaProvider {
  // Decision 2b: the authenticator app. (The unconfigured provider stays, for an environment with none.)
  return totpMfaProvider;
}

/** Decision 2b: a dangerous action's step-up: a fresh code from the account's own authenticator, verified now. */
export async function stepUpVerified(userId: string, code: unknown): Promise<boolean> {
  return (await getMfaProvider().verify(userId, typeof code === "string" ? code : "")).state === "VERIFIED";
}

/**
 * Describe step-up capability for the security dashboard: the authenticator for the console's dangerous actions and
 * changes to one's own sign-in details; sign-in recency for the authorization engine's step-up policies.
 */
export async function describeStepUp(userId: string) {
  const provider = getMfaProvider();
  const status = await provider.status(userId);
  return {
    mfaProvider: provider.name,
    mfaState: status.state,
    mfaMessage: status.message,
    enforcedMechanism: status.state === "CONFIGURED" ? "AUTHENTICATOR_CODE" : "AUTHENTICATION_RECENCY",
    note: status.state === "CONFIGURED"
      ? "Dangerous console actions and changes to your sign-in details need a fresh code from your authenticator app."
      : "No authenticator app on this account: sensitive actions require a recently authenticated session.",
  };
}
