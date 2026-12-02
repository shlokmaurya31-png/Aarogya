import { prisma } from "@/lib/db";
import { verifyPassword } from "@/lib/auth/password";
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
