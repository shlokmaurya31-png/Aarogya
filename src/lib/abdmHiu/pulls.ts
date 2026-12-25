import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { BadRequestError, ConflictError, NotFoundError, TooManyRequestsError } from "@/lib/auth/rbac";
import { rateLimit } from "@/lib/auth/rateLimit";
import { recordAuditEvent } from "@/lib/auth/audit";
import { emitDomainEvent } from "@/lib/events/emit";
import { ABDM_HI_TYPES } from "@/lib/events/catalogue";
import { requireOwnedPerson } from "@/lib/person/access";
import { queuePersonNotificationTx } from "@/lib/person/notifications";
import { appNow } from "@/lib/time/clock";
import { DEFAULT_TIME_ZONE, dayKey } from "@/lib/time/zone";
import { parseBody } from "@/lib/clinic/validate";
import { hiuAdapter, type HiType } from "./adapter";

/**
 * Patient experience — the ABDM pull (docs/PATIENT_EXPERIENCE_DESIGN.md §6). The person's own, end to end:
 *   start (REQUESTED: a consent request to the consent manager) → the person approves or declines it (the mock stands
 *   in for the ABDM app) → GRANTED, and the abdm-fetcher consumer fetches the records (FETCHED, person-owned
 *   ExternalRecord rows) → revoke stops further fetches (what was fetched stays the person's until they delete it).
 * An Aadhaar-like number anywhere in the request is refused whole; only an ABHA address (verify-only) is taken.
 */
const AADHAAR_LIKE = /(?<!\d)\d{4}[\s-]?\d{4}[\s-]?\d{4}(?!\d)/;
const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const StartSchema = z.object({
  abhaAddress: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._]{2,31}@(abdm|sbx)$/, "An ABHA address looks like name@abdm."),
  hipId: z.string().regex(/^[A-Za-z0-9_.-]{2,64}$/),
  hiTypes: z.array(z.enum(ABDM_HI_TYPES)).min(1).max(4),
  from: DAY,
  to: DAY,
}).strict();
const DecideSchema = z.object({ decision: z.enum(["APPROVE", "DENY"]) }).strict();

function refuseAadhaar(body: unknown) {
  if (AADHAAR_LIKE.test(JSON.stringify(body ?? ""))) throw new BadRequestError("Never enter an Aadhaar number. Use your ABHA address (name@abdm).");
}

async function ownPull(userId: string, pullId: string) {
  const personId = await requireOwnedPerson(userId);
  const p = await prisma.abdmPull.findUnique({ where: { id: pullId } });
  if (!p || p.personId !== personId) throw new NotFoundError();
  return p;
}

async function changeTx(tx: Prisma.TransactionClient, p: { id: string; personId: string; status: string; version: number }, to: string, data: Prisma.AbdmPullUpdateInput, actorUserId: string | null) {
  const r = await tx.abdmPull.updateMany({ where: { id: p.id, version: p.version, status: p.status as never }, data: { ...(data as object), status: to as never, version: { increment: 1 } } });
  if (r.count !== 1) throw new ConflictError("This request changed in the meantime.");
  await emitDomainEvent(tx, { type: "AbdmPullChanged", aggregateId: p.id, personId: p.personId, actorUserId, payload: { pullId: p.id, personId: p.personId, from: p.status, to } });
}

export function abdmHospitals() {
  return { hospitals: hiuAdapter().hips(), mode: hiuAdapter().mode };
}

/** Is a YYYY-MM-DD day after today in India? (Compared in UTC, "today" was refused from 00:00 to 05:30 IST.) */
export const isFutureIndiaDay = (day: string, now: Date): boolean => day > dayKey(now, DEFAULT_TIME_ZONE);

export async function startPull(userId: string, body: unknown) {
  refuseAadhaar(body);
  const b = parseBody(StartSchema, body);
  const adapter = hiuAdapter();
  const personId = await requireOwnedPerson(userId);
  const rl = await rateLimit(`abdm-pull:${personId}`, 10, 86_400_000);
  if (!rl.allowed) throw new TooManyRequestsError(rl.retryAfterMs, "You've asked for records many times today. Try again tomorrow.");
  const hip = adapter.hips().find((h) => h.hipId === b.hipId);
  if (!hip) throw new NotFoundError();
  const from = new Date(`${b.from}T00:00:00Z`), to = new Date(`${b.to}T23:59:59Z`);
  if (to < from || to.getTime() - from.getTime() > 5 * 366 * 86_400_000) throw new BadRequestError("Choose a period of up to five years.");
  if (isFutureIndiaDay(b.to, appNow())) throw new BadRequestError("The period can't end in the future.");
  const { consentRequestId } = await adapter.requestConsent({ abhaAddress: b.abhaAddress, hipId: hip.hipId, hiTypes: b.hiTypes, from, to });
  const pull = await prisma.$transaction(async (tx) => {
    const row = await tx.abdmPull.create({ data: { personId, abhaAddress: b.abhaAddress, hipId: hip.hipId, hipName: hip.name, hiTypes: b.hiTypes, fromDate: from, toDate: to, consentRequestId, requestedByUserId: userId } });
    await emitDomainEvent(tx, { type: "AbdmPullRequested", aggregateId: row.id, personId, actorUserId: userId, payload: { pullId: row.id, personId, hipId: hip.hipId, hiTypes: b.hiTypes, from: b.from, to: b.to } });
    return row;
  });
  await recordAuditEvent("abdm.pullRequested", userId, { pullId: pull.id, hipId: hip.hipId, hiTypes: b.hiTypes });
  return { id: pull.id, status: pull.status };
}

/** The person approves or declines the consent request (the mock consent manager's screen, in the app). */
export async function decidePull(userId: string, pullId: string, body: unknown) {
  const { decision } = parseBody(DecideSchema, body);
  const p = await ownPull(userId, pullId);
  if (p.status !== "REQUESTED" || !p.consentRequestId) throw new ConflictError("This request has already been decided.");
  const r = await hiuAdapter().consentStatus(p.consentRequestId, decision);
  await prisma.$transaction(async (tx) => {
    if (r.status === "GRANTED") await changeTx(tx, p, "GRANTED", { consentArtefactId: r.artefactId, artefactExpiresAt: r.expiresAt }, userId);
    else await changeTx(tx, p, "DENIED", {}, userId);
  });
  await recordAuditEvent("abdm.pullDecided", userId, { pullId: p.id, decision });
  return { id: p.id, status: r.status };
}

/** Revoking stops further fetches; what was fetched stays the person's until they delete it. */
export async function revokePull(userId: string, pullId: string) {
  const p = await ownPull(userId, pullId);
  if (!["REQUESTED", "GRANTED", "FETCHED"].includes(p.status)) throw new ConflictError("This request is already closed.");
  await prisma.$transaction((tx) => changeTx(tx, p, "REVOKED", {}, userId));
  await recordAuditEvent("abdm.pullRevoked", userId, { pullId: p.id });
  return { id: p.id, status: "REVOKED" };
}

/** abdm-fetcher: a GRANTED pull's records, fetched once, stored person-owned; the person is told in the app. */
export async function fetchGrantedPull(pullId: string): Promise<"FETCHED" | "FAILED" | "EXPIRED" | null> {
  const p = await prisma.abdmPull.findUnique({ where: { id: pullId } });
  if (!p || p.status !== "GRANTED" || !p.consentArtefactId) return null;
  if (p.artefactExpiresAt && p.artefactExpiresAt <= appNow()) {
    await prisma.$transaction((tx) => changeTx(tx, p, "EXPIRED", {}, null));
    return "EXPIRED";
  }
  let records;
  try {
    records = await hiuAdapter().fetchRecords({ artefactId: p.consentArtefactId, hipId: p.hipId, hiTypes: p.hiTypes as HiType[], from: p.fromDate, to: p.toDate });
  } catch {
    await prisma.$transaction((tx) => changeTx(tx, p, "FAILED", { statusReason: "FETCH_FAILED" }, null));
    return "FAILED";
  }
  await prisma.$transaction(async (tx) => {
    await changeTx(tx, p, "FETCHED", {}, null);
    for (const r of records) {
      await tx.externalRecord.create({ data: { personId: p.personId, pullId: p.id, hipId: p.hipId, hipName: p.hipName, hiType: r.hiType, title: r.title, recordedAt: r.recordedAt, entries: r.entries as unknown as Prisma.InputJsonValue } });
    }
    await emitDomainEvent(tx, { type: "ExternalRecordsReceived", aggregateId: p.id, personId: p.personId, actorUserId: null, payload: { pullId: p.id, personId: p.personId, count: records.length, hiTypes: [...new Set(records.map((r) => r.hiType))] } });
    await queuePersonNotificationTx(tx, { personId: p.personId, kind: "ABDM_RECORDS_ARRIVED", dedupeKey: `ABDM_RECORDS_ARRIVED:${p.id}`, detail: { count: records.length } });
  });
  return "FETCHED";
}

export async function myPulls(userId: string) {
  const personId = await requireOwnedPerson(userId);
  const rows = await prisma.abdmPull.findMany({ where: { personId }, orderBy: { createdAt: "desc" }, take: 50 });
  return { pulls: rows.map((r) => ({ id: r.id, hipName: r.hipName, hiTypes: r.hiTypes, from: r.fromDate.toISOString().slice(0, 10), to: r.toDate.toISOString().slice(0, 10), status: r.status, requestedAt: r.createdAt.toISOString(), expiresAt: r.artefactExpiresAt?.toISOString() ?? null })) };
}

/** The person's ABDM records: labelled with the hospital, read-only. */
export async function myExternalRecords(userId: string) {
  const personId = await requireOwnedPerson(userId);
  const rows = await prisma.externalRecord.findMany({ where: { personId, deletedAt: null }, orderBy: { recordedAt: "desc" }, take: 200 });
  return { records: rows.map((r) => ({ id: r.id, title: r.title, hiType: r.hiType, hipName: r.hipName, recordedAt: r.recordedAt.toISOString(), receivedAt: r.receivedAt.toISOString(), entries: r.entries, source: "ABDM" as const })) };
}

export async function deleteExternalRecord(userId: string, recordId: string) {
  const personId = await requireOwnedPerson(userId);
  const r = await prisma.externalRecord.findUnique({ where: { id: recordId } });
  if (!r || r.personId !== personId || r.deletedAt) throw new NotFoundError();
  await prisma.$transaction(async (tx) => {
    const u = await tx.externalRecord.updateMany({ where: { id: r.id, deletedAt: null }, data: { deletedAt: appNow() } });
    if (u.count !== 1) throw new ConflictError("Already deleted.");
    await emitDomainEvent(tx, { type: "ExternalRecordDeleted", aggregateId: r.id, personId, actorUserId: userId, payload: { recordId: r.id, personId, pullId: r.pullId } });
  });
  await recordAuditEvent("abdm.recordDeleted", userId, { recordId: r.id });
  return { deleted: true };
}
