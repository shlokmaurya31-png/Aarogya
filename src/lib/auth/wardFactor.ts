import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/db";
import { recordAuditEvent } from "./audit";
import { purposeKey } from "./keys";
import { ROLE_PERMISSIONS } from "./permissions";

/**
 * Security wave 2: a registered ward tablet as the second factor, on that tablet only. The tablet holds its own
 * credential (an httpOnly cookie, `<deviceId>.<secret>`, issued by a hospital admin on the tablet; only an HMAC is
 * kept). A nurse (a role that gives medicines) of the tablet's facility signs in there with their password; the
 * session is bound to the tablet and is valid only while the tablet's credential comes with each request.
 */
export const WARD_DEVICE_COOKIE = "aarogya_ward_device";
const hash = (secret: string) => createHmac("sha256", purposeKey("ward-device")).update(secret).digest("hex");

export async function issueWardDeviceCredential(admin: { userId: string; facilityId: string }, deviceId: string): Promise<{ cookie: string } | null> {
  const d = await prisma.wardDevice.findUnique({ where: { id: deviceId }, select: { id: true, facilityId: true, status: true } });
  if (!d || d.facilityId !== admin.facilityId || d.status !== "ACTIVE") return null;
  const secret = randomBytes(32).toString("base64url");
  await prisma.wardDevice.update({ where: { id: d.id }, data: { credentialHash: hash(secret), credentialIssuedAt: new Date() } });
  await recordAuditEvent("security.wardDevice.credentialIssued", admin.userId, { deviceId: d.id });
  return { cookie: `${d.id}.${secret}` };
}

/** The tablet behind a credential cookie, if it is registered, active and the secret matches. */
export async function wardDeviceFromCookie(value: string | undefined): Promise<{ id: string; facilityId: string } | null> {
  if (!value) return null;
  const dot = value.indexOf(".");
  if (dot < 1) return null;
  const id = value.slice(0, dot), secret = value.slice(dot + 1);
  const d = await prisma.wardDevice.findUnique({ where: { id }, select: { id: true, facilityId: true, status: true, credentialHash: true } });
  if (!d || d.status !== "ACTIVE" || !d.credentialHash) return null;
  const a = Buffer.from(hash(secret)), b = Buffer.from(d.credentialHash);
  return a.length === b.length && timingSafeEqual(a, b) ? { id: d.id, facilityId: d.facilityId } : null;
}

/** Whether this account may use the tablet as its second factor: a role that gives medicines, a member of its facility. */
export async function wardFactorEligible(user: { id: string; role: string }, device: { facilityId: string }): Promise<boolean> {
  const perms = (ROLE_PERMISSIONS as Record<string, readonly string[]>)[user.role] ?? [];
  if (!perms.includes("medication:administer")) return false;
  return !!(await prisma.facilityMembership.findFirst({ where: { userId: user.id, facilityId: device.facilityId, status: "ACTIVE" }, select: { id: true } }));
}
