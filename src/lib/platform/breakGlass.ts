import type { PlatformBreakGlass, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { emitDomainEvent } from "@/lib/events/emit";
import { sendEmail } from "@/lib/email/send";
import { verifyTotp } from "@/lib/auth/totp";
import { hasPasskey, verifyStepUp } from "./passkeys";
import { logError } from "@/lib/safeLog";
import { recordStaffAccess } from "@/lib/audit/recordAccess";
import { breakGlassChart, patientFacility } from "@/lib/hospital/platformBreakGlassRead";
import { ConsoleError, may, otherApprovers, type ConsoleActor } from "./access";
import { consoleEvent, writeAuditRow, type ConsoleActionRecord, type ConsoleOutcome } from "./audit";

/**
 * Security wave 1: platform break-glass. Platform staff read no clinical data; in an emergency (a support case a hospital
 * can't resolve, a suspected breach) an owner or admin may ask to read one patient's chart:
 *
 *   - a stated reason (20+ characters), one patient, time-boxed (default 60 minutes, at most 240);
 *   - two people: another owner or admin approves (never the one who asked); access starts at approval;
 *   - one owner (no one else can approve): the owner's passkey (whenever one is enrolled, bound to this patient and
 *     duration) and a fresh authenticator code with the request, then a 1-hour wait before it
 *     opens, and an email to the owner (a passkey is added to this when the console supports them);
 *   - every step is a console action (append-only audit row and its event); every read is in the record-access log,
 *     seen by the hospital admin (security/record-access) and the patient (their access log, via BREAK_GLASS).
 */
export const SINGLE_OWNER_WAIT_MS = 60 * 60_000;
type Tx = Prisma.TransactionClient;

async function act<T>(r: Omit<ConsoleActionRecord, "outcome"> & { outcome?: ConsoleOutcome }, change: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const out = await change(tx);
    const rec = { ...r, outcome: r.outcome ?? "DONE" } as ConsoleActionRecord;
    await emitDomainEvent(tx, { ...consoleEvent(await writeAuditRow(tx, rec), rec), type: "PlatformActionRecorded" });
    return out;
  });
}
const needChange = (a: ConsoleActor) => { if (!may(a.role, "CHANGE") || (a.role !== "PLATFORM_OWNER" && a.role !== "PLATFORM_ADMIN")) throw new ConsoleError(403, "ROLE", "Only an owner or admin can use break-glass."); };

/** What a single owner's passkey step-up for break-glass is bound to: this patient and this duration. */
export function breakGlassStepUp(body: { patientId?: unknown; durationMinutes?: unknown }): { kind: string; params: Record<string, unknown> } {
  const patientId = typeof body.patientId === "string" ? body.patientId.trim() : "";
  return { kind: "BREAK_GLASS", params: { patientId, durationMinutes: Math.min(240, Math.max(15, Number(body.durationMinutes ?? 60) || 60)) } };
}

export async function requestBreakGlass(actor: ConsoleActor, body: { patientId?: unknown; reason?: unknown; code?: unknown; durationMinutes?: unknown; passkey?: unknown }) {
  needChange(actor);
  const patientId = typeof body.patientId === "string" ? body.patientId.trim() : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (reason.length < 20 || reason.length > 500) throw new ConsoleError(400, "BAD_PARAMS", "A reason of 20 to 500 characters is required.");
  const duration = Math.min(240, Math.max(15, Number(body.durationMinutes ?? 60) || 60));
  const facilityId = patientId ? await patientFacility(patientId) : null;
  if (!facilityId) throw new ConsoleError(404, "NOT_FOUND", "No such patient.");
  const approvers = await otherApprovers(actor.userId);
  const now = new Date();
  if (approvers.length === 0) {
    // One owner: a fresh authenticator code now, the access opens in an hour, and the owner is emailed.
    // Command centre §16: with a passkey or security key enrolled, it is required too, bound to this patient and duration.
    if (await hasPasskey(actor.userId)) { const su = breakGlassStepUp(body); await verifyStepUp(actor, su.kind, su.params, body.passkey); }
    if (typeof body.code !== "string" || !(await verifyTotp(actor.userId, body.code.trim()))) throw new ConsoleError(400, "CODE", "A current code from your authenticator app is required.");
    const activatesAt = new Date(now.getTime() + SINGLE_OWNER_WAIT_MS);
    const g = await act({ actor: { userId: actor.userId, role: actor.role }, action: "breakGlass.request", targetType: "PlatformBreakGlass", reason }, (tx) =>
      tx.platformBreakGlass.create({ data: { requesterUserId: actor.userId, facilityId, patientId, reason, mode: "SINGLE_OWNER", status: "APPROVED", durationMinutes: duration, decidedAt: now, activatesAt, expiresAt: new Date(activatesAt.getTime() + duration * 60_000) } }));
    await sendEmail({ to: actor.email, subject: "Aarogya console: break-glass requested", text: `A break-glass access to one patient's record was requested from your console account. It opens at ${activatesAt.toISOString()} and lasts ${duration} minutes. If this wasn't you, cancel it in the console and change your password.` }).catch((e) => logError("breakGlass.email", e));
    return view(g);
  }
  const g = await act({ actor: { userId: actor.userId, role: actor.role }, action: "breakGlass.request", targetType: "PlatformBreakGlass", reason }, (tx) =>
    tx.platformBreakGlass.create({ data: { requesterUserId: actor.userId, facilityId, patientId, reason, mode: "TWO_PERSON", status: "AWAITING_APPROVAL", durationMinutes: duration } }));
  for (const a of approvers) await sendEmail({ to: a.email, subject: "Aarogya console: a break-glass request needs a second person", text: "A team member asked for break-glass access to one patient's record. Review it under Approvals in the console." }).catch((e) => logError("breakGlass.email", e));
  return view(g);
}

export async function approveBreakGlass(actor: ConsoleActor, id: string) {
  needChange(actor);
  const g = await prisma.platformBreakGlass.findUnique({ where: { id } });
  if (!g || g.status !== "AWAITING_APPROVAL") throw new ConsoleError(404, "NOT_FOUND");
  if (g.requesterUserId === actor.userId) throw new ConsoleError(403, "SAME_PERSON", "Someone else must approve your request.");
  const now = new Date();
  const out = await act({ actor: { userId: actor.userId, role: actor.role }, action: "breakGlass.approve", targetType: "PlatformBreakGlass", targetId: id }, async (tx) => {
    const r = await tx.platformBreakGlass.updateMany({ where: { id, status: "AWAITING_APPROVAL" }, data: { status: "APPROVED", approverUserId: actor.userId, decidedAt: now, activatesAt: now, expiresAt: new Date(now.getTime() + g.durationMinutes * 60_000) } });
    if (r.count !== 1) throw new ConsoleError(409, "CHANGED");
    return tx.platformBreakGlass.findUniqueOrThrow({ where: { id } });
  });
  return view(out);
}

export async function endBreakGlass(actor: ConsoleActor, id: string, how: "refuse" | "cancel") {
  needChange(actor);
  const g = await prisma.platformBreakGlass.findUnique({ where: { id } });
  if (!g || (g.status !== "AWAITING_APPROVAL" && g.status !== "APPROVED")) throw new ConsoleError(404, "NOT_FOUND");
  if (how === "refuse" && (g.status !== "AWAITING_APPROVAL" || g.requesterUserId === actor.userId)) throw new ConsoleError(403, "ROLE");
  const out = await act({ actor: { userId: actor.userId, role: actor.role }, action: how === "refuse" ? "breakGlass.refuse" : "breakGlass.cancel", targetType: "PlatformBreakGlass", targetId: id }, (tx) =>
    tx.platformBreakGlass.update({ where: { id }, data: { status: how === "refuse" ? "REFUSED" : "CANCELLED", decidedAt: new Date(), expiresAt: g.status === "APPROVED" ? new Date() : g.expiresAt } }));
  return view(out);
}

/** The chart, while the requester's grant is open; every read is audited and in the record-access log. */
export async function readBreakGlassChart(actor: ConsoleActor, id: string) {
  const g = await prisma.platformBreakGlass.findUnique({ where: { id } });
  const now = new Date();
  if (!g || g.requesterUserId !== actor.userId || g.status !== "APPROVED" || !g.activatesAt || !g.expiresAt || g.activatesAt > now || g.expiresAt <= now) throw new ConsoleError(403, "NOT_OPEN", "No open break-glass access.");
  await act({ actor: { userId: actor.userId, role: actor.role }, action: "breakGlass.read", targetType: "PlatformBreakGlass", targetId: id }, async () => undefined);
  await recordStaffAccess({ actorUserId: actor.userId, actorRole: "AAROGYA_ADMIN", facilityId: g.facilityId, patientId: g.patientId, surface: "CHART", purpose: "PLATFORM_BREAK_GLASS", breakGlassId: g.id });
  return breakGlassChart(g.patientId);
}

export async function listBreakGlass(actor: ConsoleActor) {
  if (!may(actor.role, "VIEW")) throw new ConsoleError(403, "ROLE");
  return (await prisma.platformBreakGlass.findMany({ orderBy: { createdAt: "desc" }, take: 50 })).map(view);
}

function view(g: PlatformBreakGlass) {
  return { id: g.id, mode: g.mode, status: g.status, reason: g.reason, durationMinutes: g.durationMinutes, createdAt: g.createdAt.toISOString(), activatesAt: g.activatesAt?.toISOString() ?? null, expiresAt: g.expiresAt?.toISOString() ?? null, requesterUserId: g.requesterUserId, approverUserId: g.approverUserId };
}
