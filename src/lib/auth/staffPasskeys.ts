import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { b64url, fromB64url, relyingParty, verifyAssertion, verifyRegistration, COSE_ALGS, WebAuthnError } from "@/lib/platform/webauthn";
import { recordAuditEvent } from "./audit";

/**
 * Security wave 2: passkeys (WebAuthn) as a second factor for every staff account, instead of or as well as the
 * authenticator app, on the app's host (scope APP; the console's keys are separate). The public key only is stored;
 * a challenge is one-use, five minutes, and bound to its purpose and account; user verification is required, and the
 * sign counter is checked for clones (src/lib/platform/webauthn.ts, unit-tested against software authenticators).
 */
const CHALLENGE_MS = 5 * 60_000;
type Purpose = "APP_REGISTER" | "APP_SIGN_IN";
export class PasskeyError extends Error { constructor(readonly code: string) { super(code); } }

export function appRp(host: string | null, proto: string | null) { return relyingParty(host ?? "", proto); }

async function challengeFor(userId: string, purpose: Purpose) {
  const challenge = b64url(randomBytes(32));
  const row = await prisma.platformWebAuthnChallenge.create({ data: { userId, purpose, challenge, expiresAt: new Date(Date.now() + CHALLENGE_MS) }, select: { id: true } });
  return { id: row.id, challenge };
}
async function claim(userId: string, id: unknown, purpose: Purpose): Promise<Buffer> {
  if (typeof id !== "string") throw new PasskeyError("CHALLENGE");
  const r = await prisma.platformWebAuthnChallenge.updateMany({ where: { id, userId, purpose, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
  if (r.count !== 1) throw new PasskeyError("CHALLENGE");
  return fromB64url((await prisma.platformWebAuthnChallenge.findUniqueOrThrow({ where: { id }, select: { challenge: true } })).challenge);
}
const live = (userId: string) => prisma.platformPasskey.findMany({ where: { userId, revokedAt: null, scope: "APP" }, select: { id: true, credentialId: true, transports: true, name: true, createdAt: true, lastUsedAt: true } });
export const appPasskeyCount = (userId: string) => prisma.platformPasskey.count({ where: { userId, revokedAt: null, scope: "APP" } });
export const listAppPasskeys = async (userId: string) => (await live(userId)).map(({ id, name, createdAt, lastUsedAt }) => ({ id, name, createdAt, lastUsedAt }));

/** Options for navigator.credentials.create. The caller has decided this account may add a key now. */
export async function appRegistrationOptions(user: { id: string; email: string; displayName: string }, rp: { rpId: string }) {
  const c = await challengeFor(user.id, "APP_REGISTER");
  const existing = await live(user.id);
  return { challengeId: c.id, publicKey: {
    challenge: c.challenge, rp: { id: rp.rpId, name: "Aarogya" }, user: { id: b64url(Buffer.from(user.id)), name: user.email, displayName: user.displayName },
    pubKeyCredParams: COSE_ALGS.map((alg) => ({ type: "public-key", alg })), authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
    attestation: "none", timeout: CHALLENGE_MS, excludeCredentials: existing.map((k) => ({ type: "public-key", id: k.credentialId, transports: k.transports })),
  } };
}

export async function finishAppRegistration(userId: string, b: Record<string, unknown>, rp: { rpId: string; origin: string }) {
  const challenge = await claim(userId, b.challengeId, "APP_REGISTER");
  let v: ReturnType<typeof verifyRegistration>;
  try { v = verifyRegistration({ clientDataJSON: String(b.clientDataJSON ?? ""), attestationObject: String(b.attestationObject ?? "") }, { challenge, ...rp }); }
  catch (err) { throw new PasskeyError(err instanceof WebAuthnError ? err.code : "INVALID"); }
  const credentialId = b64url(v.credentialId);
  if (await prisma.platformPasskey.findUnique({ where: { credentialId }, select: { id: true } })) throw new PasskeyError("EXISTS");
  const name = typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, 60) : "Passkey";
  const transports = Array.isArray(b.transports) ? b.transports.filter((t): t is string => typeof t === "string" && /^[a-z-]{2,20}$/.test(t)).slice(0, 6) : [];
  const k = await prisma.platformPasskey.create({ data: { userId, credentialId, publicKey: Uint8Array.from(v.publicKey), alg: v.alg, signCount: BigInt(v.signCount), transports, name, scope: "APP" }, select: { id: true, name: true } });
  await recordAuditEvent("security.mfa.passkeyAdded", userId, { passkeyId: k.id });
  return k;
}

/** Options for navigator.credentials.get at the sign-in step. */
export async function appSignInOptions(userId: string, rp: { rpId: string }) {
  const keys = await live(userId);
  if (!keys.length) throw new PasskeyError("NO_PASSKEY");
  const c = await challengeFor(userId, "APP_SIGN_IN");
  return { challengeId: c.id, publicKey: { challenge: c.challenge, rpId: rp.rpId, userVerification: "required", timeout: CHALLENGE_MS, allowCredentials: keys.map((k) => ({ type: "public-key", id: k.credentialId, transports: k.transports })) } };
}

/** Verifies a sign-in assertion for this account; false (audited) if anything is off. */
export async function verifyAppSignIn(userId: string, a: unknown, rp: { rpId: string; origin: string }): Promise<boolean> {
  const x = (a && typeof a === "object" ? a : {}) as Record<string, unknown>;
  try {
    const challenge = await claim(userId, x.challengeId, "APP_SIGN_IN");
    const key = await prisma.platformPasskey.findUnique({ where: { credentialId: String(x.credentialId ?? "") } });
    if (!key || key.userId !== userId || key.revokedAt || key.scope !== "APP") throw new PasskeyError("UNKNOWN_KEY");
    const { signCount } = verifyAssertion({ clientDataJSON: String(x.clientDataJSON ?? ""), authenticatorData: String(x.authenticatorData ?? ""), signature: String(x.signature ?? "") }, { challenge, ...rp }, { publicKey: Buffer.from(key.publicKey), signCount: Number(key.signCount) });
    await prisma.platformPasskey.update({ where: { id: key.id }, data: { signCount: BigInt(signCount), lastUsedAt: new Date() } });
    return true;
  } catch (err) {
    await recordAuditEvent("security.mfa.failed", userId, { during: "passkey", reason: err instanceof PasskeyError || err instanceof WebAuthnError ? err.code : "INVALID" });
    return false;
  }
}

export async function revokeAppPasskey(userId: string, id: string): Promise<boolean> {
  const r = await prisma.platformPasskey.updateMany({ where: { id, userId, revokedAt: null, scope: "APP" }, data: { revokedAt: new Date() } });
  if (r.count) await recordAuditEvent("security.mfa.passkeyRevoked", userId, { passkeyId: id });
  return r.count === 1;
}
