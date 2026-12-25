import { createHmac, hkdfSync, randomInt, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { ClinicPhoneCode, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/auth/rbac";
import { recordAuditEvent } from "@/lib/auth/audit";
import { rateLimit } from "@/lib/auth/rateLimit";
import { emitFacilityEvent } from "@/lib/events/facilityEvent";
import { requestAccess, decideRequest, cancelRequest } from "@/lib/sharing/requests";
import { isSameHuman } from "@/lib/doctors/self";
import { DEFAULT_SHARE_CATEGORIES } from "@/lib/sharing/categories";
import { sendSms } from "@/lib/messaging/sms";
import { recordFacilityConsentTx } from "@/lib/messaging/preferences";
import { maskPhone, renderTemplate } from "@/lib/messaging/templates";
import { appBaseUrl } from "@/lib/auth/passwordReset";
import { parseBody } from "./validate";
import type { ClinicContext } from "./context";

/**
 * Clinic first — consent at the desk (docs/CLINIC_DESIGN.md §5, docs/MESSAGING_DESIGN.md §3).
 *
 * "Ask for their record" is an access request (the default categories; the share lasts 24 hours). The patient
 * approves it in the app, or, at the desk, by reading out a one-time code sent to THEIR OWN VERIFIED phone (the
 * phone on their Aarogya account, never one typed at the desk). The doctor enters the code; the request is approved
 * as the patient's own decision (decideRequest, as the account owner), so it creates exactly the share an app
 * approval would. Staff never tick consent on the patient's behalf.
 *
 * The same code mechanism verifies a patient's record phone before the desk records their WhatsApp/SMS opt-in
 * (a patient with no Aarogya account): MESSAGING_OPT_IN.
 *
 * A code: 6 digits, a keyed hash only (never stored or logged), 10 minutes, 5 wrong tries then VOID, at most 5 codes
 * per patient per hour (a database-backed limit). Each state change emits ClinicPhoneCodeChanged in its transaction.
 */
export const CODE_TTL_MS = 10 * 60_000;
export const MAX_ATTEMPTS = 5;
export const SHARE_HOURS = 24;

function key(): Buffer {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not configured.");
  return Buffer.from(hkdfSync("sha256", secret, "aarogya", "clinic-phone-code-v1", 32));
}
export function hashPhoneCode(codeId: string, code: string): string {
  return createHmac("sha256", key()).update(`${codeId}:${code.trim()}`).digest("hex");
}
function sameHash(a: string, b: string) {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && timingSafeEqual(x, y);
}

async function codeEvent(tx: Prisma.TransactionClient, c: Pick<ClinicPhoneCode, "id" | "facilityId" | "patientId" | "purpose">, from: ClinicPhoneCode["status"] | null, to: ClinicPhoneCode["status"], actorUserId: string) {
  await emitFacilityEvent(tx, {
    type: "ClinicPhoneCodeChanged", aggregateType: "CLINIC_PHONE_CODE", aggregateId: c.id, facilityId: c.facilityId, actorUserId,
    payload: { codeId: c.id, patientId: c.patientId, purpose: c.purpose, from, to },
  });
}

async function patientAt(ctx: ClinicContext, patientId: string) {
  const p = await prisma.patient.findUnique({ where: { id: patientId }, select: { id: true, facilityId: true, phone: true, mergedIntoId: true, language: true } });
  if (!p || p.facilityId !== ctx.facilityId || p.mergedIntoId) throw new NotFoundError();
  return p;
}

/** The person behind this clinic's patient record (an ACTIVE verified link), and their verified phone. */
async function linkedPerson(ctx: ClinicContext, patientId: string) {
  const link = await prisma.personPatientLink.findFirst({ where: { patientId, facilityId: ctx.facilityId, status: "ACTIVE" }, select: { personId: true } });
  if (!link) return null;
  const [owner, phone] = await Promise.all([
    prisma.personAccount.findFirst({ where: { personId: link.personId, role: "OWNER", endedAt: null }, select: { userId: true } }),
    prisma.personContact.findFirst({ where: { personId: link.personId, kind: "PHONE", status: "ACTIVE", verifiedAt: { not: null } }, orderBy: { verifiedAt: "desc" }, select: { value: true } }),
  ]);
  const person = await prisma.person.findUnique({ where: { id: link.personId }, select: { preferredLanguage: true } });
  return { personId: link.personId, ownerUserId: owner?.userId ?? null, phone: phone?.value ?? null, language: person?.preferredLanguage ?? "en" };
}

async function issueCode(ctx: ClinicContext, input: { patientId: string; purpose: ClinicPhoneCode["purpose"]; to: string; language: string; accessRequestId?: string; channels?: ("WHATSAPP" | "SMS")[] }) {
  const limit = await rateLimit(`clinic-phone-code:${ctx.facilityId}:${input.patientId}`, 5, 3_600_000);
  if (!limit.allowed) throw new ConflictError("Too many codes for this patient. Try again in an hour.");
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const row = await prisma.$transaction(async (tx) => {
    // A new code voids any earlier one still waiting for the same thing.
    const open = await tx.clinicPhoneCode.findMany({ where: { facilityId: ctx.facilityId, patientId: input.patientId, purpose: input.purpose, status: "SENT" } });
    for (const o of open) {
      if ((await tx.clinicPhoneCode.updateMany({ where: { id: o.id, status: "SENT" }, data: { status: "VOID", decidedAt: new Date(), accessRequestId: null } })).count === 1) await codeEvent(tx, o, "SENT", "VOID", ctx.session.userId);
    }
    const c = await tx.clinicPhoneCode.create({
      data: {
        facilityId: ctx.facilityId, patientId: input.patientId, purpose: input.purpose, codeHash: "pending", requestedByUserId: ctx.session.userId,
        expiresAt: new Date(Date.now() + CODE_TTL_MS), accessRequestId: input.accessRequestId ?? null, channels: input.channels ?? [],
      },
    });
    await tx.clinicPhoneCode.update({ where: { id: c.id }, data: { codeHash: hashPhoneCode(c.id, code) } });
    await codeEvent(tx, c, null, "SENT", ctx.session.userId);
    return c;
  });
  // The catalogue's CONSENT_CODE, in the patient's language: no clinic name, nothing clinical.
  const text = renderTemplate("CONSENT_CODE", { code }, input.language, { base: appBaseUrl() });
  const sent = await sendSms(input.to, text);
  await recordAuditEvent("clinic.phoneCodeSent", ctx.session.userId, { codeId: row.id, purpose: input.purpose, delivered: sent.delivered }, { facilityId: ctx.facilityId, patientId: input.patientId });
  if (!sent.delivered) throw new ConflictError("The code could not be sent. Ask the patient to approve in the Aarogya app instead.");
  return { codeId: row.id, sentTo: maskPhone(input.to), expiresAt: row.expiresAt.toISOString() };
}

/** Checks a code (counting a wrong try; VOID after 5). Returns the code row once CONFIRMED. */
async function confirmCode(ctx: ClinicContext, codeId: string, code: string, purpose: ClinicPhoneCode["purpose"]) {
  const c = await prisma.clinicPhoneCode.findUnique({ where: { id: codeId } });
  if (!c || c.facilityId !== ctx.facilityId || c.purpose !== purpose) throw new NotFoundError();
  if (c.status !== "SENT") throw new ConflictError("This code is no longer valid. Send a new one.");
  if (c.expiresAt <= new Date()) {
    await prisma.$transaction(async (tx) => {
      if ((await tx.clinicPhoneCode.updateMany({ where: { id: c.id, status: "SENT" }, data: { status: "EXPIRED", decidedAt: new Date() } })).count === 1) await codeEvent(tx, c, "SENT", "EXPIRED", ctx.session.userId);
    });
    throw new ConflictError("This code has expired. Send a new one.");
  }
  if (!/^\d{6}$/.test(code.trim()) || !sameHash(c.codeHash, hashPhoneCode(c.id, code))) {
    const voided = await prisma.$transaction(async (tx) => {
      const r = await tx.clinicPhoneCode.updateMany({ where: { id: c.id, status: "SENT", attempts: { lt: MAX_ATTEMPTS } }, data: { attempts: { increment: 1 } } });
      const now = await tx.clinicPhoneCode.findUniqueOrThrow({ where: { id: c.id }, select: { attempts: true, status: true } });
      if (r.count === 1 && now.attempts >= MAX_ATTEMPTS && now.status === "SENT") {
        await tx.clinicPhoneCode.update({ where: { id: c.id }, data: { status: "VOID", decidedAt: new Date() } });
        await codeEvent(tx, c, "SENT", "VOID", ctx.session.userId);
        return true;
      }
      return false;
    });
    throw new BadRequestError(voided ? "Too many wrong tries. Send a new code." : "That code is not right.");
  }
  const ok = await prisma.$transaction(async (tx) => {
    const r = await tx.clinicPhoneCode.updateMany({ where: { id: c.id, status: "SENT" }, data: { status: "CONFIRMED", decidedAt: new Date() } });
    if (r.count !== 1) return false;
    await codeEvent(tx, c, "SENT", "CONFIRMED", ctx.session.userId);
    return true;
  });
  if (!ok) throw new ConflictError("This code is no longer valid. Send a new one.");
  return c;
}

// ── Record access ─────────────────────────────────────────────────────────

const AskSchema = z.object({ patientId: z.string().min(1).max(64), byCode: z.boolean().default(false) }).strict();

/**
 * "Ask for their record": an access request to the patient's app; with byCode, also a code to their verified phone.
 * Only a doctor; only about a patient linked to an Aarogya account; never the doctor's own record.
 */
export async function askForRecord(ctx: ClinicContext, body: unknown) {
  const b = parseBody(AskSchema, body);
  await patientAt(ctx, b.patientId);
  const person = await linkedPerson(ctx, b.patientId);
  if (!person) throw new ConflictError("This patient has no Aarogya account linked here. You see this clinic's own visits only.");
  if (await isSameHuman({ userId: ctx.session.userId }, person.personId)) throw new NotFoundError();
  // An open request from this doctor is reused (a second "ask" only sends a code).
  const open = await prisma.accessRequest.findFirst({ where: { personId: person.personId, requesterUserId: ctx.session.userId, status: "REQUESTED", expiresAt: { gt: new Date() } }, select: { id: true } });
  const requestId = open?.id ?? (await requestAccess({ userId: ctx.session.userId, facilityId: ctx.facilityId, role: ctx.session.role }, { patientId: b.patientId, purpose: "CONSULTATION", categories: [...DEFAULT_SHARE_CATEGORIES], reason: "Consultation at the clinic today." })).id;
  if (!b.byCode) return { requestId, code: null };
  if (!person.phone) throw new ConflictError("No verified phone on the patient's Aarogya account. Ask them to approve in the app.");
  const code = await issueCode(ctx, { patientId: b.patientId, purpose: "RECORD_ACCESS", to: person.phone, language: person.language, accessRequestId: requestId });
  return { requestId, code };
}

const EnterSchema = z.object({ codeId: z.string().min(1).max(64), code: z.string().trim().min(1).max(10) }).strict();

/** The doctor enters the code the patient read out: the request is approved as the patient's decision (24 hours). */
export async function enterRecordCode(ctx: ClinicContext, body: unknown) {
  const b = parseBody(EnterSchema, body);
  const c = await confirmCode(ctx, b.codeId, b.code, "RECORD_ACCESS");
  if (!c.accessRequestId) throw new NotFoundError();
  const req = await prisma.accessRequest.findUnique({ where: { id: c.accessRequestId }, select: { personId: true, requesterUserId: true, status: true } });
  if (!req || req.requesterUserId !== ctx.session.userId) throw new NotFoundError();
  const owner = await prisma.personAccount.findFirst({ where: { personId: req.personId, role: "OWNER", endedAt: null }, select: { userId: true } });
  if (!owner) throw new NotFoundError();
  // The patient's own decision, read out from their own phone: decideRequest as the account owner, the narrowest
  // validity it allows (1 day = the designed 24 hours), only the categories asked for.
  const decided = await decideRequest(owner.userId, c.accessRequestId, { decision: "APPROVE", validDays: 1 });
  await recordAuditEvent("clinic.phoneCodeDecided", ctx.session.userId, { codeId: c.id, purpose: "RECORD_ACCESS", shareId: decided.shareId }, { facilityId: ctx.facilityId, patientId: c.patientId });
  return { shareId: decided.shareId, hours: SHARE_HOURS };
}

export async function withdrawRecordRequest(ctx: ClinicContext, requestId: string) {
  return cancelRequest({ userId: ctx.session.userId, facilityId: ctx.facilityId, role: ctx.session.role }, requestId);
}

// ── Messaging opt-in at the desk (a patient with no Aarogya account) ─────────

const OptInSchema = z.object({ patientId: z.string().min(1).max(64), channels: z.array(z.enum(["WHATSAPP", "SMS"])).min(1).max(2) }).strict();

/** Sends a code to the phone on the clinic's record, to verify it before the patient's spoken opt-in is recorded. */
export async function startMessagingOptIn(ctx: ClinicContext, body: unknown) {
  const b = parseBody(OptInSchema, body);
  const p = await patientAt(ctx, b.patientId);
  if (await linkedPerson(ctx, b.patientId)) throw new ConflictError("This patient has an Aarogya account: they choose their messages in the app.");
  if (!p.phone) throw new BadRequestError("Add the patient's mobile number first.");
  return issueCode(ctx, { patientId: p.id, purpose: "MESSAGING_OPT_IN", to: p.phone, language: p.language ?? "en", channels: [...new Set(b.channels)] });
}

export async function confirmMessagingOptIn(ctx: ClinicContext, body: unknown) {
  const b = parseBody(EnterSchema, body);
  const c = await confirmCode(ctx, b.codeId, b.code, "MESSAGING_OPT_IN");
  await prisma.$transaction(async (tx) => {
    for (const channel of c.channels) await recordFacilityConsentTx(tx, { facilityId: ctx.facilityId, patientId: c.patientId, channel, to: "OPTED_IN", byUserId: ctx.session.userId });
  });
  await recordAuditEvent("clinic.phoneCodeDecided", ctx.session.userId, { codeId: c.id, purpose: "MESSAGING_OPT_IN", channels: c.channels }, { facilityId: ctx.facilityId, patientId: c.patientId });
  return { channels: c.channels };
}
