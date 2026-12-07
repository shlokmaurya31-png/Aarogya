import { prisma } from "@/lib/db";
import { rateLimit } from "@/lib/auth/rateLimit";
import { recordAuditEvent } from "@/lib/auth/audit";
import { emitFacilityEvent } from "@/lib/events/facilityEvent";
import { logRecordAccess } from "@/lib/sharing/accessLog";
import { getStorageAdapter } from "@/lib/storage";
import { appNow } from "@/lib/time/clock";
import { hashLinkToken } from "./queue";

/**
 * Messaging (docs/MESSAGING_DESIGN.md §5) — a token link from a message. It opens exactly ONE prescription (the
 * ClinicalDocument it was made for), at most 3 times, for 24 hours. Never anything else: a lab report or any other
 * document needs sign-in, and the token can't be widened. Every open is MessageLinkOpened (in the transaction that
 * counts it) and, for a person, a line in their access log. Anything wrong (unknown, expired, used up, revoked, not a
 * prescription) is the same answer: "expired", with no hint of what it was for. Opens are rate-limited per address
 * in the database.
 */
export type LinkOpen =
  | { ok: true; title: string; facilityName: string; issuedAt: string; downloadUrl: string; opensLeft: number }
  | { ok: false; reason: "EXPIRED" | "RATE_LIMITED" };

const EXPIRED = { ok: false as const, reason: "EXPIRED" as const };

export async function openMessageLink(raw: string, ip: string): Promise<LinkOpen> {
  const limit = await rateLimit(`message-link:${ip}`, 20, 15 * 60_000);
  if (!limit.allowed) return { ok: false, reason: "RATE_LIMITED" };
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(raw)) return EXPIRED;
  const t = await prisma.messageLinkToken.findUnique({ where: { tokenHash: hashLinkToken(raw) } });
  const now = appNow();
  if (!t || t.revokedAt || t.expiresAt <= now || t.opens >= t.maxOpens) {
    if (t) await recordAuditEvent("messaging.linkRefused", null, { linkId: t.id }, { facilityId: t.facilityId });
    return EXPIRED;
  }
  const doc = await prisma.clinicalDocument.findUnique({ where: { id: t.clinicalDocumentId }, select: { id: true, type: true, status: true, title: true, storageRef: true, createdAt: true, facilityId: true, patientId: true, accessPolicy: true } });
  // Prescriptions only, still current, still the same record.
  if (!doc || !doc.storageRef || doc.type !== "PRESCRIPTION" || doc.status !== "CURRENT" || doc.accessPolicy !== "PATIENT_VISIBLE" || doc.facilityId !== t.facilityId || doc.patientId !== t.patientId) return EXPIRED;
  const opens = await prisma.$transaction(async (tx) => {
    const r = await tx.messageLinkToken.updateMany({ where: { id: t.id, opens: t.opens, revokedAt: null, expiresAt: { gt: now } }, data: { opens: { increment: 1 } } });
    if (r.count !== 1) return null;
    const n = t.opens + 1;
    await emitFacilityEvent(tx, { type: "MessageLinkOpened", aggregateType: "MESSAGE_LINK_TOKEN", aggregateId: t.id, facilityId: t.facilityId, actorUserId: null, payload: { linkId: t.id, documentId: doc.id, opens: n } });
    if (t.personId) await logRecordAccess({ personId: t.personId, actorUserId: null, facilityId: t.facilityId, via: "MESSAGE_LINK", surface: "DOCUMENT_DOWNLOAD", documentId: doc.id }, tx);
    return n;
  });
  if (opens === null) return EXPIRED;
  await recordAuditEvent("messaging.linkOpened", null, { linkId: t.id, opens }, { facilityId: t.facilityId, patientId: t.patientId });
  const facility = await prisma.facility.findUnique({ where: { id: t.facilityId }, select: { name: true } });
  const { url } = await getStorageAdapter().signedDownloadUrl(doc.storageRef!, 300);
  return { ok: true, title: doc.title, facilityName: facility?.name ?? "", issuedAt: doc.createdAt.toISOString(), downloadUrl: url, opensLeft: t.maxOpens - opens };
}
