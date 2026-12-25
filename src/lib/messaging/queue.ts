import { createHash, randomBytes } from "node:crypto";
import type { MessagingChannel, OutboundMessage, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { isDemoFacility } from "@/lib/clinic/demoFlag";
import { emitDomainEvent } from "@/lib/events/emit";
import { emitFacilityEvent } from "@/lib/events/facilityEvent";
import { appBaseUrl } from "@/lib/auth/passwordReset";
import { logError } from "@/lib/safeLog";
import { sendSms } from "./sms";
import { sendWhatsApp } from "./whatsapp";
import { TEMPLATES, maskPhone, messagingLanguage, renderTemplate, type TemplateId } from "./templates";

/**
 * Messaging (docs/MESSAGING_DESIGN.md §2, §5, §6) — queueing and sending.
 *
 * A business transaction QUEUES a message (an OutboundMessage row, PersonMessageQueued or FacilityMessageQueued, in
 * that transaction) on the patient's channel: WhatsApp if opted in, else SMS if opted in, else nothing. The text is
 * made only when it is sent, by the message-sender consumer after the commit (at-least-once; the row's attempts
 * counter claims it, so it's sent once). The sender re-checks the opt-in first (opting out wins at once), falls back
 * from WhatsApp to SMS once, and records the outcome with OutboundMessageStatusChanged. Logs keep the message id,
 * template, channel, status and a masked number: never the text.
 *
 * Refs are closed: a clinical document id (RX_READY's token link), a facility id (the sender's name, if chosen).
 */
export interface MessageRefs { documentId?: string; facilityId?: string; encounterId?: string }

export const LINK_TTL_MS = 24 * 3_600_000;
export const LINK_MAX_OPENS = 3;

async function personChannel(tx: Prisma.TransactionClient, personId: string, forced?: MessagingChannel): Promise<MessagingChannel | null> {
  const rows = await tx.messagingPreference.findMany({ where: { personId, status: "OPTED_IN" }, select: { channel: true } });
  const ch = rows.map((r) => r.channel);
  if (forced) return ch.includes(forced) ? forced : null;
  return ch.includes("WHATSAPP") ? "WHATSAPP" : ch.includes("SMS") ? "SMS" : null;
}

async function facilityChannel(tx: Prisma.TransactionClient, facilityId: string, patientId: string, forced?: MessagingChannel): Promise<MessagingChannel | null> {
  const rows = await tx.facilityMessagingConsent.findMany({ where: { facilityId, patientId, status: "OPTED_IN" }, select: { channel: true } });
  const ch = rows.map((r) => r.channel);
  if (forced) return ch.includes(forced) ? forced : null;
  return ch.includes("WHATSAPP") ? "WHATSAPP" : ch.includes("SMS") ? "SMS" : null;
}

/** Queues a template to a person (no opt-in: nothing is queued, null). */
export async function queueForPersonTx(tx: Prisma.TransactionClient, input: { personId: string; template: TemplateId; refs?: MessageRefs; channel?: MessagingChannel }): Promise<string | null> {
  const channel = await personChannel(tx, input.personId, input.channel);
  if (!channel) return null;
  const person = await tx.person.findUnique({ where: { id: input.personId }, select: { preferredLanguage: true, status: true } });
  if (!person || person.status !== "ACTIVE") return null;
  const m = await tx.outboundMessage.create({
    data: { ownerType: "PERSON", personId: input.personId, channel, template: input.template, templateVersion: TEMPLATES[input.template].version, language: messagingLanguage(person.preferredLanguage), refs: (input.refs ?? {}) as Prisma.InputJsonValue },
  });
  await emitDomainEvent(tx, { type: "PersonMessageQueued", aggregateId: m.id, personId: input.personId, payload: { messageId: m.id, personId: input.personId, template: input.template, channel } });
  return m.id;
}

/** Queues a template to a facility's patient with no Aarogya account (the desk-recorded opt-in). */
export async function queueForFacilityPatientTx(tx: Prisma.TransactionClient, input: { facilityId: string; patientId: string; template: TemplateId; refs?: MessageRefs; channel?: MessagingChannel }): Promise<string | null> {
  const channel = await facilityChannel(tx, input.facilityId, input.patientId, input.channel);
  if (!channel) return null;
  const p = await tx.patient.findUnique({ where: { id: input.patientId }, select: { language: true, facilityId: true } });
  if (!p || p.facilityId !== input.facilityId) return null;
  const m = await tx.outboundMessage.create({
    data: { ownerType: "FACILITY_PATIENT", facilityId: input.facilityId, patientId: input.patientId, channel, template: input.template, templateVersion: TEMPLATES[input.template].version, language: messagingLanguage(p.language), refs: (input.refs ?? {}) as Prisma.InputJsonValue },
  });
  await emitFacilityEvent(tx, { type: "FacilityMessageQueued", aggregateType: "OUTBOUND_MESSAGE", aggregateId: m.id, facilityId: input.facilityId, actorUserId: null, payload: { messageId: m.id, template: input.template, channel, owner: "FACILITY_PATIENT" } });
  return m.id;
}

/**
 * Clinic pilot: queues a no-content template to a staff member (a doctor's critical alert) on the channel they opted
 * into on their verified work phone (StaffAlertPreference). English: a work login has no language of its own yet.
 */
export async function queueForStaffTx(tx: Prisma.TransactionClient, input: { userId: string; facilityId: string; template: "STAFF_CRITICAL_ALERT" }): Promise<string | null> {
  const rows = await tx.staffAlertPreference.findMany({ where: { userId: input.userId, status: "OPTED_IN" }, select: { channel: true } });
  const ch = rows.map((r) => r.channel);
  const channel: MessagingChannel | null = ch.includes("WHATSAPP") ? "WHATSAPP" : ch.includes("SMS") ? "SMS" : null;
  if (!channel) return null;
  const m = await tx.outboundMessage.create({
    data: { ownerType: "STAFF", recipientUserId: input.userId, facilityId: input.facilityId, channel, template: input.template, templateVersion: TEMPLATES[input.template].version, language: "en", refs: {} },
  });
  await emitFacilityEvent(tx, { type: "FacilityMessageQueued", aggregateType: "OUTBOUND_MESSAGE", aggregateId: m.id, facilityId: input.facilityId, actorUserId: null, payload: { messageId: m.id, template: input.template, channel, owner: "STAFF" } });
  return m.id;
}

export function hashLinkToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

/** Where a message goes now, and whether the channel is still opted in (opting out wins at once). */
async function destination(m: OutboundMessage, channel: MessagingChannel): Promise<string | null> {
  // Clinic pilot (f): nothing a demo clinic queues ever leaves (its patients are synthetic).
  if (await isDemoFacility(m.facilityId)) return null;
  if (m.ownerType === "PERSON" && m.personId) {
    const pref = await prisma.messagingPreference.findUnique({ where: { personId_channel: { personId: m.personId, channel } }, select: { status: true, contactId: true } });
    if (pref?.status !== "OPTED_IN") return null;
    const phone = await prisma.personContact.findFirst({
      where: { personId: m.personId, kind: "PHONE", status: "ACTIVE", verifiedAt: { not: null }, ...(pref.contactId ? { id: pref.contactId } : {}) },
      orderBy: { verifiedAt: "desc" }, select: { value: true },
    });
    return phone?.value ?? null;
  }
  if (m.ownerType === "STAFF" && m.recipientUserId) {
    const pref = await prisma.staffAlertPreference.findUnique({ where: { userId_channel: { userId: m.recipientUserId, channel } }, select: { status: true, loginPhoneId: true } });
    if (pref?.status !== "OPTED_IN") return null;
    const phone = await prisma.loginPhone.findUnique({ where: { id: pref.loginPhoneId }, select: { userId: true, status: true, phone: true } });
    return phone && phone.userId === m.recipientUserId && phone.status === "VERIFIED" ? phone.phone : null;
  }
  if (m.ownerType === "FACILITY_PATIENT" && m.facilityId && m.patientId) {
    const c = await prisma.facilityMessagingConsent.findUnique({ where: { facilityId_patientId_channel: { facilityId: m.facilityId, patientId: m.patientId, channel } }, select: { status: true } });
    if (c?.status !== "OPTED_IN") return null;
    return (await prisma.patient.findUnique({ where: { id: m.patientId }, select: { phone: true } }))?.phone ?? null;
  }
  return null;
}

async function senderName(m: OutboundMessage, refs: MessageRefs): Promise<string | null> {
  if (m.ownerType !== "PERSON" || !m.personId || !refs.facilityId) return null;
  const show = await prisma.messagingPreference.findFirst({ where: { personId: m.personId, showSenderName: true }, select: { id: true } });
  if (!show) return null;
  return (await prisma.facility.findUnique({ where: { id: refs.facilityId }, select: { name: true } }))?.name ?? null;
}

async function linkFor(m: OutboundMessage, refs: MessageRefs): Promise<{ link?: string; tokenId?: string }> {
  const base = appBaseUrl();
  const t = TEMPLATES[m.template as TemplateId];
  if (t.link === "SIGN_IN") return { link: `${base}/app` };
  if (t.link !== "TOKEN") return {};
  // A token opens exactly this one prescription, 3 times, for 24 hours (sha-256 stored only).
  if (!refs.documentId) throw new Error("token link without a document");
  const doc = await prisma.clinicalDocument.findUnique({ where: { id: refs.documentId }, select: { facilityId: true, patientId: true } });
  if (!doc) throw new Error("document gone");
  const raw = randomBytes(32).toString("base64url");
  const row = await prisma.messageLinkToken.create({
    data: { tokenHash: hashLinkToken(raw), messageId: m.id, facilityId: doc.facilityId, patientId: doc.patientId, personId: m.personId, clinicalDocumentId: refs.documentId, expiresAt: new Date(Date.now() + LINK_TTL_MS), maxOpens: LINK_MAX_OPENS },
  });
  return { link: `${base}/m/${raw}`, tokenId: row.id };
}

/** Sends one queued message (the message-sender consumer). Idempotent by message id. */
export async function sendQueuedMessage(messageId: string): Promise<"SENT" | "FAILED" | "FELL_BACK" | "SKIPPED" | null> {
  const m = await prisma.outboundMessage.findUnique({ where: { id: messageId } });
  if (!m || m.status !== "QUEUED") return null;
  const claim = await prisma.outboundMessage.updateMany({ where: { id: m.id, status: "QUEUED", attempts: m.attempts }, data: { attempts: { increment: 1 } } });
  if (claim.count !== 1) return null;
  const refs = (m.refs ?? {}) as MessageRefs;
  let to: "SENT" | "FAILED" | "FELL_BACK" | "SKIPPED" = "SKIPPED";
  let reason: string | null = null;
  let channel = m.channel;
  let masked: string | null = null;
  let tokenId: string | undefined;
  try {
    let phone = await destination(m, m.channel);
    // The patient opted out of this channel since: fall to SMS only if they are opted into SMS.
    if (!phone && m.channel === "WHATSAPP") {
      const sms = await destination(m, "SMS");
      if (sms) { phone = sms; channel = "SMS"; }
    }
    if (!phone) {
      reason = "NOT_OPTED_IN";
    } else {
      const { link, tokenId: tid } = await linkFor(m, refs);
      tokenId = tid;
      const text = renderTemplate(m.template as TemplateId, link ? { link } : {}, m.language, { base: appBaseUrl(), sender: await senderName(m, refs) });
      masked = maskPhone(phone);
      if (channel === "WHATSAPP") {
        const r = await sendWhatsApp(phone, m.template, text);
        if (r.delivered) to = "SENT";
        else {
          const sms = await destination(m, "SMS");
          if (sms && (await sendSms(sms, text)).delivered) { to = "FELL_BACK"; channel = "SMS"; masked = maskPhone(sms); }
          else { to = "FAILED"; reason = r.reason.toUpperCase(); }
        }
      } else {
        const r = await sendSms(phone, text);
        to = r.delivered ? (channel !== m.channel ? "FELL_BACK" : "SENT") : "FAILED";
        if (!r.delivered) reason = r.reason.toUpperCase();
      }
    }
  } catch (err) {
    logError("messaging.send", err);
    to = "FAILED";
    reason = "ERROR";
  }
  await prisma.$transaction(async (tx) => {
    const r = await tx.outboundMessage.updateMany({ where: { id: m.id, status: "QUEUED" }, data: { status: to, channel, statusReason: reason, maskedTo: masked, sentAt: to === "SENT" || to === "FELL_BACK" ? new Date() : null } });
    if (r.count !== 1) return;
    // A link from a message that never went out can't be opened.
    if (tokenId && (to === "FAILED" || to === "SKIPPED")) await tx.messageLinkToken.update({ where: { id: tokenId }, data: { revokedAt: new Date() } });
    await emitDomainEvent(tx, { type: "OutboundMessageStatusChanged", aggregateId: m.id, payload: { messageId: m.id, from: "QUEUED", to, channel } });
  });
  return to;
}
