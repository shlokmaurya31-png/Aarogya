import { z } from "zod";
import type { MessagingChannel, MessagingOptStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { BadRequestError, ConflictError } from "@/lib/auth/rbac";
import { recordAuditEvent } from "@/lib/auth/audit";
import { emitDomainEvent } from "@/lib/events/emit";
import { emitFacilityEvent } from "@/lib/events/facilityEvent";
import { requireOwnedPerson } from "@/lib/person/access";
import { parseBody } from "@/lib/clinic/validate";
import { queueForPersonTx, queueForFacilityPatientTx } from "./queue";
import { maskPhone } from "./templates";

/**
 * Messaging (docs/MESSAGING_DESIGN.md §3) — who may be messaged on which channel. Nothing goes by WhatsApp or SMS
 * without an opt-in for that channel, to a verified phone. Opting out takes effect at once (the sender re-checks
 * before every send). Each change emits its event in its transaction.
 *
 *   MessagingPreference         a person's own choice (the app), per channel; "show the sender's name" (off by default)
 *   FacilityMessagingConsent    a facility patient with no Aarogya account: recorded at the desk after a code
 *                               verified the phone (src/lib/clinic/consent.ts)
 */
const CHANNELS = ["WHATSAPP", "SMS"] as const;

async function verifiedPhone(personId: string) {
  return prisma.personContact.findFirst({ where: { personId, kind: "PHONE", status: "ACTIVE", verifiedAt: { not: null } }, orderBy: { verifiedAt: "desc" }, select: { id: true, value: true } });
}

export async function ownMessagingPreferences(userId: string) {
  const personId = await requireOwnedPerson(userId);
  const [rows, phone] = await Promise.all([prisma.messagingPreference.findMany({ where: { personId } }), verifiedPhone(personId)]);
  const by = new Map(rows.map((r) => [r.channel, r]));
  return {
    phone: phone ? maskPhone(phone.value) : null,
    showSenderName: rows.some((r) => r.showSenderName),
    channels: CHANNELS.map((c) => ({ channel: c, optedIn: by.get(c)?.status === "OPTED_IN", version: by.get(c)?.version ?? 0 })),
  };
}

const SetSchema = z.object({ channel: z.enum(CHANNELS), optedIn: z.boolean(), showSenderName: z.boolean().optional() }).strict();

async function setPreferenceTx(tx: Prisma.TransactionClient, input: { personId: string; channel: MessagingChannel; to: MessagingOptStatus; showSenderName?: boolean; source: "APP" | "CLINIC_DESK" | "LAB_DESK"; byUserId: string; contactId: string | null }) {
  const prev = await tx.messagingPreference.findUnique({ where: { personId_channel: { personId: input.personId, channel: input.channel } } });
  const showSenderName = input.showSenderName ?? prev?.showSenderName ?? false;
  if (prev && prev.status === input.to && prev.showSenderName === showSenderName) return { changed: false, id: prev.id };
  const row = prev
    ? await tx.messagingPreference.update({ where: { id: prev.id }, data: { status: input.to, showSenderName, source: input.source, recordedByUserId: input.byUserId, contactId: input.contactId, recordedAt: new Date(), version: { increment: 1 } } })
    : await tx.messagingPreference.create({ data: { personId: input.personId, channel: input.channel, status: input.to, showSenderName, source: input.source, recordedByUserId: input.byUserId, contactId: input.contactId } });
  await emitDomainEvent(tx, {
    type: "MessagingPreferenceChanged", aggregateId: row.id, personId: input.personId, actorUserId: input.byUserId,
    payload: { preferenceId: row.id, personId: input.personId, channel: input.channel, from: prev?.status ?? null, to: input.to, source: input.source, showSenderName },
  });
  return { changed: prev?.status !== input.to, id: row.id };
}

/** The person's own choice in the app. Opting in needs a verified phone; it's confirmed by one message on that channel. */
export async function setOwnMessagingPreference(userId: string, body: unknown) {
  const b = parseBody(SetSchema, body);
  const personId = await requireOwnedPerson(userId);
  const phone = await verifiedPhone(personId);
  if (b.optedIn && !phone) throw new BadRequestError("Add and verify your mobile number first.");
  await prisma.$transaction(async (tx) => {
    const r = await setPreferenceTx(tx, { personId, channel: b.channel, to: b.optedIn ? "OPTED_IN" : "OPTED_OUT", showSenderName: b.showSenderName, source: "APP", byUserId: userId, contactId: phone?.id ?? null });
    // "Show the sender's name" is one choice for both channels.
    if (b.showSenderName !== undefined) {
      const other = await tx.messagingPreference.findUnique({ where: { personId_channel: { personId, channel: b.channel === "SMS" ? "WHATSAPP" : "SMS" } } });
      if (other && other.showSenderName !== b.showSenderName) await setPreferenceTx(tx, { personId, channel: other.channel, to: other.status, showSenderName: b.showSenderName, source: "APP", byUserId: userId, contactId: other.contactId });
    }
    if (r.changed && b.optedIn) await queueForPersonTx(tx, { personId, template: "OPT_IN_CONFIRMED", channel: b.channel });
  });
  await recordAuditEvent("messaging.preferenceChanged", userId, { channel: b.channel, optedIn: b.optedIn });
  return ownMessagingPreferences(userId);
}

/** A desk-recorded opt-in or opt-out for a facility patient with no account (the phone verified by a code first). */
export async function recordFacilityConsentTx(tx: Prisma.TransactionClient, input: { facilityId: string; patientId: string; channel: MessagingChannel; to: MessagingOptStatus; byUserId: string }) {
  const prev = await tx.facilityMessagingConsent.findUnique({ where: { facilityId_patientId_channel: { facilityId: input.facilityId, patientId: input.patientId, channel: input.channel } } });
  if (prev?.status === input.to) return prev.id;
  if (!prev && input.to === "OPTED_OUT") return null;
  const row = prev
    ? await tx.facilityMessagingConsent.update({ where: { id: prev.id }, data: { status: input.to, recordedByUserId: input.byUserId, recordedAt: new Date(), version: { increment: 1 }, ...(input.to === "OPTED_IN" ? { phoneVerifiedAt: new Date() } : {}) } })
    : await tx.facilityMessagingConsent.create({ data: { facilityId: input.facilityId, patientId: input.patientId, channel: input.channel, status: input.to, phoneVerifiedAt: new Date(), recordedByUserId: input.byUserId } });
  await emitFacilityEvent(tx, {
    type: "FacilityMessagingConsentChanged", aggregateType: "FACILITY_MESSAGING_CONSENT", aggregateId: row.id, facilityId: input.facilityId, actorUserId: input.byUserId,
    payload: { consentId: row.id, patientId: input.patientId, channel: input.channel, from: prev?.status ?? null, to: input.to },
  });
  if (input.to === "OPTED_IN") await queueForFacilityPatientTx(tx, { facilityId: input.facilityId, patientId: input.patientId, template: "OPT_IN_CONFIRMED", channel: input.channel });
  return row.id;
}

const DeskOptOutSchema = z.object({ patientId: z.string().min(1).max(64), channel: z.enum(CHANNELS) }).strict();

/** The desk records a patient's "stop" (no code needed: stopping is always allowed). */
export async function deskOptOut(actor: { userId: string; facilityId: string }, body: unknown) {
  const b = parseBody(DeskOptOutSchema, body);
  const p = await prisma.patient.findUnique({ where: { id: b.patientId }, select: { facilityId: true } });
  if (!p || p.facilityId !== actor.facilityId) throw new ConflictError("Not found.");
  await prisma.$transaction((tx) => recordFacilityConsentTx(tx, { facilityId: actor.facilityId, patientId: b.patientId, channel: b.channel, to: "OPTED_OUT", byUserId: actor.userId }));
  await recordAuditEvent("messaging.facilityConsentRecorded", actor.userId, { channel: b.channel, to: "OPTED_OUT" }, { facilityId: actor.facilityId, patientId: b.patientId });
  return { channel: b.channel, optedIn: false };
}

/** The channels a facility patient (no account) is opted into here. */
export async function facilityPatientChannels(facilityId: string, patientId: string) {
  const rows = await prisma.facilityMessagingConsent.findMany({ where: { facilityId, patientId, status: "OPTED_IN" }, select: { channel: true } });
  return rows.map((r) => r.channel);
}
