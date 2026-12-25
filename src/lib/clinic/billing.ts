import { z } from "zod";
import { prisma } from "@/lib/db";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/auth/rbac";
import { recordAuditEvent } from "@/lib/auth/audit";
import { emitFacilityEvent } from "@/lib/events/facilityEvent";
import { createCharge } from "@/lib/hospital/billing/chargeCapture";
import { draftInvoiceForAccount, addChargeToInvoice, issueInvoice } from "@/lib/hospital/billing/invoices";
import { recordPayment, allocatePayment } from "@/lib/hospital/billing/payments";
import { facilityTimeZone, zonedDay } from "@/lib/time/zone";
import { appNow } from "@/lib/time/clock";
import { parseBody } from "./validate";
import { clinicToday } from "./queue";
import type { ClinicContext } from "./context";

/**
 * Clinic first — the receipt and the day's close (docs/CLINIC_DESIGN.md §7).
 *
 * A receipt is the Hospital OS's own billing: charges, an invoice issued, and one payment per mode, allocated, all in
 * ONE transaction (each with its event) plus ClinicReceiptIssued. Modes are CASH and UPI, MARKED by the clinic: money
 * goes to the clinic's own account or hand, never through Aarogya (no gateway is called here, ever). A correction is a
 * new receipt; an issued one is never edited. The day close totals the day's payments by mode and locks the day:
 * no receipt is issued for a closed day.
 */
const LineSchema = z.object({ description: z.string().trim().min(2).max(80), amountMinor: z.number().int().min(0).max(10_000_000), category: z.enum(["CONSULTATION", "PROCEDURE", "PHARMACY", "OTHER"]).default("CONSULTATION") }).strict();
const PaySchema = z.object({ method: z.enum(["CASH", "UPI"]), amountMinor: z.number().int().min(1).max(10_000_000), referenceNo: z.string().trim().max(40).optional() }).strict();
const ReceiptSchema = z.object({
  lines: z.array(LineSchema).min(1).max(10),
  payments: z.array(PaySchema).max(2).default([]),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
}).strict();

async function dayClosed(facilityId: string, day: string) {
  return Boolean(await prisma.clinicDayClose.findUnique({ where: { facilityId_day: { facilityId, day } }, select: { id: true } }));
}

/** The consultation fee the doctor set for this clinic (the receipt's first line, editable). */
export async function receiptDefaults(ctx: ClinicContext, encounterId: string) {
  const e = await prisma.encounter.findUnique({ where: { id: encounterId }, select: { facilityId: true } });
  if (!e || e.facilityId !== ctx.facilityId) throw new NotFoundError();
  const loc = await prisma.practiceLocation.findFirst({ where: { facilityId: ctx.facilityId, active: true }, select: { feeMinor: true } });
  const existing = await prisma.invoice.findFirst({ where: { encounterId, status: { in: ["ISSUED", "PARTIALLY_PAID", "PAID"] } }, select: { id: true, invoiceNumber: true, totalMinor: true } });
  return { feeMinor: loc?.feeMinor ?? 0, existing };
}

export async function issueReceipt(ctx: ClinicContext, encounterId: string, body: unknown) {
  const b = parseBody(ReceiptSchema, body);
  const e = await prisma.encounter.findUnique({ where: { id: encounterId }, select: { id: true, facilityId: true, patientId: true } });
  if (!e || e.facilityId !== ctx.facilityId) throw new NotFoundError();
  const day = await clinicToday(ctx.facilityId);
  if (await dayClosed(ctx.facilityId, day)) throw new ConflictError("Today is closed. Receipts start again tomorrow.");
  const total = b.lines.reduce((s, l) => s + l.amountMinor, 0);
  const paid = b.payments.reduce((s, p) => s + p.amountMinor, 0);
  if (paid > total) throw new BadRequestError("Payments are more than the receipt's total.");
  if (total === 0) throw new BadRequestError("A receipt needs an amount. A free visit needs no receipt.");
  const done = await prisma.$transaction(async (tx) => {
    // The same key twice is the same receipt (a double tap).
    const replay = await tx.payment.findFirst({ where: { facilityId: ctx.facilityId, idempotencyKey: { startsWith: `${b.idempotencyKey}:` } }, select: { id: true } });
    if (replay) {
      const inv = await tx.invoice.findFirst({ where: { encounterId: e.id, status: { not: "DRAFT" } }, orderBy: { issuedAt: "desc" }, select: { id: true, invoiceNumber: true, totalMinor: true } });
      if (inv) return { invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, totalMinor: inv.totalMinor, replay: true };
    }
    const charges = [];
    for (const l of b.lines) {
      charges.push((await createCharge(tx, { encounterId: e.id, patientId: e.patientId, facilityId: ctx.facilityId, description: l.description, category: l.category, unitPriceMinor: l.amountMinor, postedByUserId: ctx.session.userId, sourceType: "ClinicReceipt" })).charge);
    }
    const inv = await draftInvoiceForAccount(tx, { encounterId: e.id, patientId: e.patientId, facilityId: ctx.facilityId, generatedByUserId: ctx.session.userId });
    for (const c of charges) await addChargeToInvoice(tx, inv.id, c.id);
    const issued = await issueInvoice(tx, inv.id, { byUserId: ctx.session.userId });
    for (const [i, p] of b.payments.entries()) {
      const { payment } = await recordPayment(tx, { encounterId: e.id, patientId: e.patientId, facilityId: ctx.facilityId, amountMinor: p.amountMinor, method: p.method, idempotencyKey: `${b.idempotencyKey}:${i}`, referenceNo: p.referenceNo, receivedByUserId: ctx.session.userId });
      await allocatePayment(tx, { paymentId: payment.id, invoiceId: inv.id, amountMinor: p.amountMinor, allocatedByUserId: ctx.session.userId });
    }
    await emitFacilityEvent(tx, {
      type: "ClinicReceiptIssued", aggregateType: "CLINIC_RECEIPT", aggregateId: inv.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, encounterId: e.id,
      payload: { invoiceId: inv.id, encounterId: e.id, patientId: e.patientId, lines: b.lines.length, methods: [...new Set(b.payments.map((p) => p.method))] },
    });
    const row = issued as { invoiceNumber?: string | null; totalMinor?: number } | undefined;
    return { invoiceId: inv.id, invoiceNumber: row?.invoiceNumber ?? null, totalMinor: row?.totalMinor ?? total, replay: false };
  });
  if (!done.replay) await recordAuditEvent("clinic.receiptIssued", ctx.session.userId, { invoiceId: done.invoiceId, lines: b.lines.length, paidMinor: paid }, { facilityId: ctx.facilityId, patientId: e.patientId, encounterId: e.id });
  return { ...done, paidMinor: paid, dueMinor: total - paid };
}

/** The receipt to print (the screen's print view): the clinic's letterhead, lines, payments. Its own data only. */
export async function receiptView(ctx: ClinicContext, invoiceId: string) {
  const inv = await prisma.invoice.findUnique({ where: { id: invoiceId }, include: { lines: true } });
  if (!inv || inv.facilityId !== ctx.facilityId) throw new NotFoundError();
  const [patient, settings, payments] = await Promise.all([
    prisma.patient.findUniqueOrThrow({ where: { id: inv.patientId }, select: { fullName: true, uhid: true } }),
    prisma.clinicSettings.findUnique({ where: { facilityId: ctx.facilityId }, select: { letterhead: true } }),
    prisma.paymentAllocation.findMany({ where: { invoiceId: inv.id }, select: { amountMinor: true, payment: { select: { method: true, receivedAt: true } } } }),
  ]);
  return {
    letterhead: settings?.letterhead ?? null, number: inv.invoiceNumber, issuedAt: inv.issuedAt, patient: { name: patient.fullName, uhid: patient.uhid },
    lines: inv.lines.map((l) => ({ description: l.description, amountMinor: l.netAmountMinor })), totalMinor: inv.totalMinor,
    payments: payments.map((p) => ({ method: p.payment.method, amountMinor: p.amountMinor })), dueMinor: inv.totalMinor - inv.allocatedMinor,
  };
}

async function dayBounds(facilityId: string, day: string) {
  const tz = await facilityTimeZone(prisma, facilityId);
  return zonedDay(day, tz);
}

/** The tokens that became a visit: the patient is with the doctor, or done. One still waiting or skipped isn't a visit. */
async function visited<T extends { queueEntryId: string }>(facilityId: string, tokens: T[]): Promise<T[]> {
  if (!tokens.length) return [];
  const rows = await prisma.queueEntry.findMany({ where: { facilityId, id: { in: tokens.map((t) => t.queueEntryId) }, status: { in: ["IN_SERVICE", "COMPLETED"] } }, select: { id: true } });
  const ids = new Set(rows.map((r) => r.id));
  return tokens.filter((t) => ids.has(t.queueEntryId));
}

/** Today's money, by mode (counts and sums only), and the visits. */
export async function daySummary(ctx: ClinicContext, dayArg?: string) {
  const day = dayArg && /^\d{4}-\d{2}-\d{2}$/.test(dayArg) ? dayArg : await clinicToday(ctx.facilityId);
  const { start, end } = await dayBounds(ctx.facilityId, day);
  const [payments, receipts, visits, closed] = await Promise.all([
    prisma.payment.groupBy({ by: ["method"], where: { facilityId: ctx.facilityId, receivedAt: { gte: start, lt: end }, status: "RECEIVED" }, _sum: { amountMinor: true }, _count: { _all: true } }),
    prisma.invoice.count({ where: { facilityId: ctx.facilityId, issuedAt: { gte: start, lt: end } } }),
    prisma.clinicToken.findMany({ where: { facilityId: ctx.facilityId, day }, select: { day: true, queueEntryId: true } }).then((ts) => visited(ctx.facilityId, ts)).then((ts) => ts.length),
    prisma.clinicDayClose.findUnique({ where: { facilityId_day: { facilityId: ctx.facilityId, day } }, select: { createdAt: true } }),
  ]);
  const byMethod = Object.fromEntries(payments.map((p) => [p.method, { count: p._count._all, amountMinor: p._sum.amountMinor ?? 0 }]));
  return { day, receipts, visits, byMethod, totalMinor: payments.reduce((s, p) => s + (p._sum.amountMinor ?? 0), 0), closedAt: closed?.createdAt ?? null };
}

/** Closes the day: the totals by mode, frozen; no more receipts that day. */
export async function closeDay(ctx: ClinicContext) {
  const s = await daySummary(ctx);
  if (s.closedAt) throw new ConflictError("Today is already closed.");
  const close = await prisma.$transaction(async (tx) => {
    const c = await tx.clinicDayClose.create({ data: { facilityId: ctx.facilityId, day: s.day, closedByUserId: ctx.session.userId, totals: { byMethod: s.byMethod, totalMinor: s.totalMinor, receipts: s.receipts } } });
    const payments = Object.values(s.byMethod).reduce((n, m) => n + m.count, 0);
    await emitFacilityEvent(tx, { type: "ClinicDayClosed", aggregateType: "CLINIC_DAY_CLOSE", aggregateId: c.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, payload: { closeId: c.id, receipts: s.receipts, payments } });
    return c;
  }).catch((err: unknown) => {
    if ((err as { code?: string }).code === "P2002") throw new ConflictError("Today is already closed.");
    throw err;
  });
  await recordAuditEvent("clinic.dayClosed", ctx.session.userId, { closeId: close.id, receipts: s.receipts, totalMinor: s.totalMinor }, { facilityId: ctx.facilityId });
  return { ...s, closedAt: close.createdAt };
}

/** Simple reports: the last 30 days, per day (visits, receipts, money by mode). Counts only. */
export async function clinicReport(ctx: ClinicContext) {
  const tz = await facilityTimeZone(prisma, ctx.facilityId);
  const since = new Date(appNow().getTime() - 30 * 86_400_000);
  const [tokens, pays] = await Promise.all([
    prisma.clinicToken.findMany({ where: { facilityId: ctx.facilityId, createdAt: { gte: since } }, select: { day: true, queueEntryId: true } }).then((ts) => visited(ctx.facilityId, ts)),
    prisma.payment.findMany({ where: { facilityId: ctx.facilityId, receivedAt: { gte: since }, status: "RECEIVED" }, select: { method: true, amountMinor: true, receivedAt: true } }),
  ]);
  const days = new Map<string, { day: string; visits: number; cashMinor: number; upiMinor: number }>();
  const get = (d: string) => days.get(d) ?? days.set(d, { day: d, visits: 0, cashMinor: 0, upiMinor: 0 }).get(d)!;
  for (const t of tokens) get(t.day).visits += 1;
  for (const p of pays) {
    const d = get(zonedDay(p.receivedAt, tz).day);
    if (p.method === "CASH") d.cashMinor += p.amountMinor;
    else if (p.method === "UPI") d.upiMinor += p.amountMinor;
  }
  return { days: [...days.values()].sort((a, b) => b.day.localeCompare(a.day)) };
}
