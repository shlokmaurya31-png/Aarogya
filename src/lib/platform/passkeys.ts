import { randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { headers } from "next/headers";
import { prisma } from "@/lib/db";
import { emitDomainEvent } from "@/lib/events/emit";
import { stepUpVerified } from "@/lib/auth/authorize/sessionControl";
import { ConsoleError, may, type ConsoleActor } from "./access";
import { consoleEvent, writeAuditRow, type ConsoleActionRecord } from "./audit";
import { b64url, bindingOf, fromB64url, relyingParty, verifyAssertion, verifyRegistration, WebAuthnError, COSE_ALGS } from "./webauthn";

/**
 * Command centre §16.3: passkeys and hardware security keys for platform staff (a step-up factor beside the
 * authenticator app, which stays mandatory). Adding or revoking a key needs a fresh authenticator code. Every add,
 * rename, revoke and failed assertion is a console action: an append-only audit row and its event, together.
 */
const CHALLENGE_MS = 5 * 60_000;
export const RECOMMENDED_KEYS = 2;

async function record(tx: Prisma.TransactionClient, r: ConsoleActionRecord) {
  await emitDomainEvent(tx, { ...consoleEvent(await writeAuditRow(tx, r), r), type: "PlatformActionRecorded" });
}
async function audit(r: ConsoleActionRecord) { await prisma.$transaction((tx) => record(tx, r)); }

/** The relying party of this request (the console host, checked by requireConsole already). */
export async function currentRp(): Promise<{ rpId: string; origin: string }> {
  let h: Awaited<ReturnType<typeof headers>> | null = null;
  try { h = await headers(); } catch { h = null; } // outside a request (the tick, a gate): the first ADMIN_HOST entry
  if (h?.get("host")) return relyingParty(h.get("host")!, h.get("x-forwarded-proto"));
  return relyingParty((process.env.ADMIN_HOST ?? "").split(",")[0].trim(), null);
}

/** Keys are for the members who make dangerous requests: owners and admins (a viewer or support member changes nothing). */
function keyHolder(actor: ConsoleActor) { if (!may(actor.role, "APPROVE")) throw new ConsoleError(403, "ROLE", "Security keys are for owners and admins."); }
async function freshCode(actor: ConsoleActor, code: unknown) {
  if (!(await stepUpVerified(actor.userId, code))) throw new ConsoleError(403, "REAUTH", "Enter a current code from your authenticator app.");
}

/** A one-use challenge (registration, or a step-up bound to one action). */
export async function newChallenge(userId: string, purpose: "REGISTER" | "STEP_UP", binding: string | null = null) {
  const challenge = randomBytes(32);
  const row = await prisma.platformWebAuthnChallenge.create({ data: { userId, purpose, binding, challenge: b64url(challenge), expiresAt: new Date(Date.now() + CHALLENGE_MS) }, select: { id: true } });
  return { id: row.id, challenge: b64url(challenge) };
}

/** Claims a challenge once: unexpired, unused, this member's, this purpose (and binding). */
export async function claimChallenge(userId: string, id: unknown, purpose: "REGISTER" | "STEP_UP", binding: string | null = null): Promise<Buffer> {
  if (typeof id !== "string" || !id) throw new ConsoleError(400, "PASSKEY_CHALLENGE", "Start again: the security-key request expired.");
  const c = await prisma.platformWebAuthnChallenge.findUnique({ where: { id } });
  if (!c || c.userId !== userId || c.purpose !== purpose || c.usedAt || c.expiresAt < new Date() || (binding !== null && c.binding !== binding)) throw new ConsoleError(400, "PASSKEY_CHALLENGE", "Start again: the security-key request expired or was for something else.");
  const used = await prisma.platformWebAuthnChallenge.updateMany({ where: { id, usedAt: null }, data: { usedAt: new Date() } });
  if (!used.count) throw new ConsoleError(400, "PASSKEY_CHALLENGE", "That security-key request was already used.");
  return fromB64url(c.challenge);
}

export async function listPasskeys(userId: string) {
  return prisma.platformPasskey.findMany({ where: { userId, revokedAt: null, scope: "CONSOLE" }, orderBy: { createdAt: "asc" }, select: { id: true, name: true, createdAt: true, lastUsedAt: true, transports: true } });
}
export async function hasPasskey(userId: string) { return (await prisma.platformPasskey.count({ where: { userId, revokedAt: null, scope: "CONSOLE" } })) > 0; }

/** Step 1 of adding a key: a fresh authenticator code, then the browser's creation options. */
export async function registrationOptions(actor: ConsoleActor, code: unknown) {
  keyHolder(actor);
  await freshCode(actor, code);
  const rp = await currentRp();
  const c = await newChallenge(actor.userId, "REGISTER");
  const existing = await prisma.platformPasskey.findMany({ where: { userId: actor.userId, revokedAt: null, scope: "CONSOLE" }, select: { credentialId: true, transports: true } });
  return {
    challengeId: c.id,
    publicKey: {
      challenge: c.challenge,
      rp: { id: rp.rpId, name: "Aarogya console" },
      user: { id: b64url(Buffer.from(actor.userId)), name: actor.email, displayName: actor.displayName },
      pubKeyCredParams: COSE_ALGS.map((alg) => ({ type: "public-key", alg })),
      authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
      attestation: "none",
      timeout: CHALLENGE_MS,
      excludeCredentials: existing.map((k) => ({ type: "public-key", id: k.credentialId, transports: k.transports })),
    },
  };
}

/** Step 2: the browser's answer, verified and stored (the public key only). */
export async function finishRegistration(actor: ConsoleActor, b: Record<string, unknown>) {
  keyHolder(actor);
  const challenge = await claimChallenge(actor.userId, b.challengeId, "REGISTER");
  const rp = await currentRp();
  const name = typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, 60) : "Security key";
  const transports = Array.isArray(b.transports) ? b.transports.filter((t): t is string => typeof t === "string" && /^[a-z-]{2,20}$/.test(t)).slice(0, 6) : [];
  let v: ReturnType<typeof verifyRegistration>;
  try { v = verifyRegistration({ clientDataJSON: String(b.clientDataJSON ?? ""), attestationObject: String(b.attestationObject ?? "") }, { challenge, ...rp }); }
  catch (err) {
    await audit({ actor, action: "passkey.add", targetType: "PlatformPasskey", outcome: "REFUSED", reason: err instanceof WebAuthnError ? err.code : "INVALID" });
    throw new ConsoleError(400, "PASSKEY_INVALID", "That security key's answer couldn't be verified.");
  }
  const credentialId = b64url(v.credentialId);
  if (await prisma.platformPasskey.findUnique({ where: { credentialId }, select: { id: true } })) throw new ConsoleError(409, "PASSKEY_EXISTS", "That key is already added.");
  return prisma.$transaction(async (tx) => {
    const k = await tx.platformPasskey.create({ data: { userId: actor.userId, credentialId, publicKey: Uint8Array.from(v.publicKey), alg: v.alg, signCount: BigInt(v.signCount), transports, name }, select: { id: true, name: true } });
    await record(tx, { actor, action: "passkey.add", targetType: "PlatformPasskey", targetId: k.id, outcome: "DONE" });
    return k;
  });
}

export async function renamePasskey(actor: ConsoleActor, id: string, name: unknown) {
  keyHolder(actor);
  if (typeof name !== "string" || !name.trim() || name.length > 60) throw new ConsoleError(400, "BAD_PARAMS", "Give the key a name (1–60 characters).");
  await prisma.$transaction(async (tx) => {
    const r = await tx.platformPasskey.updateMany({ where: { id, userId: actor.userId, revokedAt: null, scope: "CONSOLE" }, data: { name: name.trim() } });
    if (!r.count) throw new ConsoleError(404, "NOT_FOUND");
    await record(tx, { actor, action: "passkey.rename", targetType: "PlatformPasskey", targetId: id, outcome: "DONE" });
  });
}

/** Revoke one of one's own keys, with a fresh authenticator code. (A second owner revokes another member's key by
 *  removing or re-adding the member; RUNBOOK §12.) */
export async function revokePasskey(actor: ConsoleActor, id: string, code: unknown) {
  keyHolder(actor);
  await freshCode(actor, code);
  await prisma.$transaction(async (tx) => {
    const r = await tx.platformPasskey.updateMany({ where: { id, userId: actor.userId, revokedAt: null, scope: "CONSOLE" }, data: { revokedAt: new Date() } });
    if (!r.count) throw new ConsoleError(404, "NOT_FOUND");
    await record(tx, { actor, action: "passkey.revoke", targetType: "PlatformPasskey", targetId: id, outcome: "DONE" });
  });
}

/** Step-up for one action: options for navigator.credentials.get, bound to the action's kind and parameters. */
export async function stepUpOptions(actor: ConsoleActor, kind: string, params: Record<string, unknown>) {
  const keys = await prisma.platformPasskey.findMany({ where: { userId: actor.userId, revokedAt: null, scope: "CONSOLE" }, select: { credentialId: true, transports: true } });
  if (!keys.length) throw new ConsoleError(403, "PASSKEY_REQUIRED", "Add a passkey or security key first (Settings → Security keys).");
  const rp = await currentRp();
  const c = await newChallenge(actor.userId, "STEP_UP", bindingOf(kind, params));
  return { challengeId: c.id, publicKey: { challenge: c.challenge, rpId: rp.rpId, userVerification: "required", timeout: CHALLENGE_MS, allowCredentials: keys.map((k) => ({ type: "public-key", id: k.credentialId, transports: k.transports })) } };
}

/** Verifies a step-up assertion for exactly this action; returns the credential id used. Failures are audited. */
export async function verifyStepUp(actor: ConsoleActor, kind: string, params: Record<string, unknown>, a: unknown): Promise<string> {
  const x = (a && typeof a === "object" ? a : {}) as Record<string, unknown>;
  const refuse = async (code: string) => {
    await audit({ actor, action: `dangerous.${kind}`, targetType: "PlatformPasskey", outcome: "REFUSED", reason: `passkey ${code}` });
    return new ConsoleError(403, "PASSKEY_FAILED", "The security key check failed. Try again.");
  };
  if (!a) throw new ConsoleError(403, "PASSKEY_REQUIRED", "Confirm with your passkey or security key.");
  const challenge = await claimChallenge(actor.userId, x.challengeId, "STEP_UP", bindingOf(kind, params)).catch(async (e) => { throw e instanceof ConsoleError ? await refuse("CHALLENGE") : e; });
  const key = await prisma.platformPasskey.findUnique({ where: { credentialId: String(x.credentialId ?? "") } });
  if (!key || key.userId !== actor.userId || key.revokedAt || key.scope !== "CONSOLE") throw await refuse("UNKNOWN_KEY");
  const rp = await currentRp();
  try {
    const { signCount } = verifyAssertion({ clientDataJSON: String(x.clientDataJSON ?? ""), authenticatorData: String(x.authenticatorData ?? ""), signature: String(x.signature ?? "") }, { challenge, ...rp }, { publicKey: Buffer.from(key.publicKey), signCount: Number(key.signCount) });
    await prisma.platformPasskey.update({ where: { id: key.id }, data: { signCount: BigInt(signCount), lastUsedAt: new Date() } });
  } catch (err) {
    throw await refuse(err instanceof WebAuthnError ? err.code : "INVALID");
  }
  return key.credentialId;
}

/** Security posture (§18.5): console members with and without a key, by role. Counts only. */
export async function passkeyCoverage() {
  const members = await prisma.platformMember.findMany({ where: { removedAt: null }, select: { role: true, userId: true } });
  const withKey = new Set((await prisma.platformPasskey.groupBy({ by: ["userId"], where: { revokedAt: null, scope: "CONSOLE" } })).map((r) => r.userId));
  const keyCounts = new Map((await prisma.platformPasskey.groupBy({ by: ["userId"], where: { revokedAt: null }, _count: { _all: true } })).map((r) => [r.userId, r._count._all]));
  const by = new Map<string, { role: string; members: number; withKey: number; withTwo: number }>();
  for (const m of members) {
    const r = by.get(m.role) ?? { role: m.role, members: 0, withKey: 0, withTwo: 0 };
    r.members += 1; if (withKey.has(m.userId)) r.withKey += 1; if ((keyCounts.get(m.userId) ?? 0) >= RECOMMENDED_KEYS) r.withTwo += 1;
    by.set(m.role, r);
  }
  return [...by.values()];
}

/** Housekeeping: used or expired challenges older than a day go (the tick). */
export async function purgeWebAuthnChallenges(now = new Date()) {
  return (await prisma.platformWebAuthnChallenge.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - 86_400_000) } } })).count;
}
