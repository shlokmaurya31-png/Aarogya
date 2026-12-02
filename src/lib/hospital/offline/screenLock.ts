import { prisma } from "@/lib/db";
import { randomBytes } from "node:crypto";
import { SCRYPT_PARAMS, verifyPassword } from "@/lib/auth/password";
import { stepUpVerified } from "@/lib/auth/authorize/sessionControl";
import { bindSessionToWardDevice, unlockWardSession } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/auth/audit";
import { NotFoundError } from "@/lib/auth/rbac";

/**
 * Decision 2c: the ward tablet's screen lock (docs/SECURITY_CHECKLIST.md, V3.3.2's recorded exception). A nurse's
 * session on a registered, active ward device of their facility is bound to it; it locks after 5 minutes idle and is
 * unlocked with the nurse's own password, or their authenticator code if they have one; it ends at 12 hours.
 */
export async function bindWardDevice(nurse: { userId: string; facilityId: string }, sid: string, deviceId: unknown) {
  const d = typeof deviceId === "string" ? await prisma.wardDevice.findUnique({ where: { id: deviceId }, select: { id: true, facilityId: true, status: true } }) : null;
  if (!d || d.facilityId !== nurse.facilityId || d.status !== "ACTIVE") throw new NotFoundError("Device not found.");
  await bindSessionToWardDevice(sid, d.id);
  await recordAuditEvent("security.session.wardBound", nurse.userId, { deviceId: d.id });
  return { bound: true, lockAfterMinutes: 5 };
}

/** The nurse's password or authenticator code; refused otherwise (audited, nothing secret kept). */
export async function unlockWardTablet(userId: string, sid: string, body: { password?: unknown; code?: unknown }): Promise<boolean> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true, mfaEnabledAt: true } });
  if (!u) return false;
  const ok = typeof body.code === "string" && body.code && u.mfaEnabledAt ? await stepUpVerified(userId, body.code)
    : typeof body.password === "string" && (await verifyPassword(body.password, u.passwordHash));
  await recordAuditEvent(ok ? "security.session.wardUnlocked" : "security.session.wardUnlockFailed", userId, {});
  if (ok) await unlockWardSession(sid);
  return !!ok;
}

/**
 * Decision 3c (RAG Phase 8a): offline unlock. After the nurse's password is checked online (sign-in or an online
 * unlock on the tablet), this issues what the tablet needs to check that password later with no network: a fresh
 * per-device salt and scrypt parameters at least the server's (SCRYPT_PARAMS), good until the facility's offline limit
 * (offlinePackHours). The tablet derives and keeps the verifier itself, encrypted; nothing secret is stored here or
 * returned. Binds the session to the tablet as well (the sign-in happens before the ward app binds it).
 */
export async function issueOfflineVerifier(nurse: { userId: string; facilityId: string }, sid: string, deviceId: unknown, password: unknown, now = new Date()) {
  const d = typeof deviceId === "string" ? await prisma.wardDevice.findUnique({ where: { id: deviceId }, select: { id: true, facilityId: true, status: true } }) : null;
  if (!d || d.facilityId !== nurse.facilityId || d.status !== "ACTIVE") throw new NotFoundError("Device not found.");
  const u = await prisma.user.findUnique({ where: { id: nurse.userId }, select: { passwordHash: true, tokenVersion: true, lockedAt: true } });
  if (!u || u.lockedAt || typeof password !== "string" || !(await verifyPassword(password, u.passwordHash))) {
    await recordAuditEvent("security.session.wardVerifierRefused", nurse.userId, { deviceId: d.id });
    return null;
  }
  const facility = await prisma.facility.findUniqueOrThrow({ where: { id: d.facilityId }, select: { offlinePackHours: true } });
  const { logN, r, p, keyLength, saltBytes } = SCRYPT_PARAMS;
  const expiresAt = new Date(now.getTime() + facility.offlinePackHours * 3_600_000);
  const v = await prisma.$transaction(async (tx) => {
    await tx.wardOfflineVerifier.updateMany({ where: { deviceId: d.id, userId: nurse.userId, replacedAt: null }, data: { replacedAt: now } });
    return tx.wardOfflineVerifier.create({ data: { deviceId: d.id, userId: nurse.userId, facilityId: d.facilityId, salt: randomBytes(saltBytes).toString("hex"), logN, r, p, keyLength, tokenVersion: u.tokenVersion, expiresAt } });
  });
  await bindSessionToWardDevice(sid, d.id);
  await recordAuditEvent("security.session.wardVerifierIssued", nurse.userId, { deviceId: d.id, expiresAt: expiresAt.toISOString() });
  return { id: v.id, salt: v.salt, logN, r, p, keyLength, expiresAt: expiresAt.toISOString() };
}

/**
 * Whether a tablet's offline verifier is still good: asked at every sync, with no session (a revoked session must
 * still be told). Answers only true/false. False once it's expired or replaced, the device is revoked, or the user's
 * tokenVersion moved on (password changed, signed out everywhere, role change, revoked) or the account was locked.
 */
export async function offlineVerifierValid(deviceId: unknown, verifierId: unknown, now = new Date()): Promise<boolean> {
  if (typeof deviceId !== "string" || typeof verifierId !== "string") return false;
  const v = await prisma.wardOfflineVerifier.findUnique({ where: { id: verifierId }, select: { deviceId: true, userId: true, tokenVersion: true, expiresAt: true, replacedAt: true, device: { select: { status: true } } } });
  if (!v || v.deviceId !== deviceId || v.replacedAt || v.expiresAt <= now || v.device.status !== "ACTIVE") return false;
  const u = await prisma.user.findUnique({ where: { id: v.userId }, select: { tokenVersion: true, lockedAt: true } });
  return !!u && !u.lockedAt && u.tokenVersion === v.tokenVersion;
}
