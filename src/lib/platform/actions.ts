import type { PlatformRole, Prisma } from "@prisma/client";
import { sendAnnouncement, setFlag } from "./console2";
import { prisma } from "@/lib/db";
import { sendEmail } from "@/lib/email/send";
import { stepUpVerified } from "@/lib/auth/authorize/sessionControl";
import { logError } from "@/lib/safeLog";
import { setLanguageSwitch } from "@/lib/ai/languages";
import { recordClinicalSignOff, revokeClinicalSignOff } from "@/lib/hospital/offline/switch";
import { decideTimeZoneChange } from "@/lib/hospital/facilityTimeZoneChange";
import { setOverride, publishOverride } from "@/lib/config/overrides";
import { loadActorMemberships } from "@/lib/auth/tenantContext";
import { ConsoleError, consoleMembers, may, otherApprovers, type ConsoleActor } from "./access";
import { consoleEvent, writeAuditRow, type ConsoleActionRecord, type ConsoleOutcome } from "./audit";
import { emitDomainEvent } from "@/lib/events/emit";
import { verifyStepUp } from "./passkeys";
import { executeMfaReset } from "@/lib/auth/mfaReset";


// The action's audit row and its event, in the same transaction (a private helper, so the emit rule sees the emit).
async function record(tx: Prisma.TransactionClient, r: ConsoleActionRecord): Promise<void> {
  await emitDomainEvent(tx, { ...consoleEvent(await writeAuditRow(tx, r), r), type: "PlatformActionRecorded" });
}
async function act<T>(r: Omit<ConsoleActionRecord, "outcome"> & { outcome?: ConsoleOutcome }, change: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const out = await change(tx);
    await record(tx, { ...r, outcome: r.outcome ?? "DONE" });
    return out;
  });
}

/**
 * Platform console (docs/PLATFORM_CONSOLE_DESIGN.md §4): dangerous actions need two people.
 *
 *   request  an owner or admin, with a reason and a fresh authenticator code: a PlatformPendingAction; nothing changes
 *   approve  a different owner or admin, with a fresh code: the action runs at once
 *   single owner (command centre §16.2) when nobody else could approve (one owner, no admin):
 *            - a guarded kind (SINGLE_OWNER_GUARDED) needs a passkey assertion bound to this action, a fresh code, and
 *              waits 1 hour; the owner is emailed on request and again when it runs; cancellable until then
 *            - any other dangerous kind runs at once after a fresh code
 *   cancel   the requester, or any member but a viewer, while pending
 *
 * Each kind is one registered executor below; there is no path that runs an arbitrary change.
 */
export const DANGEROUS_KINDS = [
  "REAL_DATA_ON", "PHI_ANTHROPIC_ON", "PHI_VOYAGE_ON", "EXTERNAL_KNOWLEDGE_ON", "LANGUAGE_ON",
  "CLINICAL_SIGNOFF_RECORD", "CLINICAL_SIGNOFF_REVOKE", "ORG_SUSPEND", "ORG_OFFBOARD",
  "MEMBER_GRANT_PRIVILEGED", "MEMBER_REMOVE_PRIVILEGED", "AI_RESUME", "FACILITY_TIME_ZONE",
  // Console 2: an announcement to every hospital; a feature flag marked dangerous turned on for a hospital.
  "ANNOUNCE_ALL", "FLAG_ON_DANGEROUS",
  // Security wave 2: reset a hospital staff member's second factor (the platform path; hospitals use two admins).
  "STAFF_MFA_RESET",
] as const;
export type DangerousKind = (typeof DANGEROUS_KINDS)[number];
/** Command centre §16.2: the kinds that, with a single owner, need a passkey, a fresh code and the 1-hour wait. */
export const SINGLE_OWNER_GUARDED: ReadonlySet<DangerousKind> = new Set<DangerousKind>([
  "REAL_DATA_ON", "PHI_ANTHROPIC_ON", "PHI_VOYAGE_ON", "EXTERNAL_KNOWLEDGE_ON", "LANGUAGE_ON",
  "CLINICAL_SIGNOFF_RECORD", "CLINICAL_SIGNOFF_REVOKE", "ORG_SUSPEND", "ORG_OFFBOARD", "AI_RESUME",
  "MEMBER_GRANT_PRIVILEGED", "MEMBER_REMOVE_PRIVILEGED", "STAFF_MFA_RESET",
]);
/** Command centre §16.2: the single-owner wait (replacing the 24 hours of §4.3). */
export const SINGLE_OWNER_WAIT_MS = 3600_000;

type P = Record<string, unknown>;
const str = (p: P, k: string) => { const v = p[k]; if (typeof v !== "string" || !v.trim() || v.length > 200) throw new ConsoleError(400, "BAD_PARAMS", `${k} is required.`); return v.trim(); };

/** Validates a request's parameters (at request time, so a bad one never waits). */
function validate(kind: DangerousKind, p: P): P {
  switch (kind) {
    case "REAL_DATA_ON": case "PHI_ANTHROPIC_ON": case "PHI_VOYAGE_ON": case "AI_RESUME": return {};
    case "EXTERNAL_KNOWLEDGE_ON": case "ORG_SUSPEND": case "ORG_OFFBOARD": return { organizationId: str(p, "organizationId") };
    case "LANGUAGE_ON": return { language: str(p, "language"), evaluationId: str(p, "evaluationId") };
    case "CLINICAL_SIGNOFF_RECORD": return { advisorName: str(p, "advisorName"), reference: str(p, "reference"), signedOffAt: str(p, "signedOffAt") };
    case "CLINICAL_SIGNOFF_REVOKE": return { signOffId: str(p, "signOffId"), revokeReason: str(p, "revokeReason") };
    case "MEMBER_GRANT_PRIVILEGED": {
      const role = str(p, "role");
      if (role !== "PLATFORM_OWNER" && role !== "PLATFORM_ADMIN") throw new ConsoleError(400, "BAD_PARAMS", "role must be PLATFORM_OWNER or PLATFORM_ADMIN.");
      return { userId: str(p, "userId"), role };
    }
    case "MEMBER_REMOVE_PRIVILEGED": return { memberId: str(p, "memberId") };
    case "STAFF_MFA_RESET": return { userId: str(p, "userId") };
    case "ANNOUNCE_ALL": return { announcementId: str(p, "announcementId") };
    case "FLAG_ON_DANGEROUS": return { flagKey: str(p, "flagKey"), organizationId: str(p, "organizationId") };
    case "FACILITY_TIME_ZONE": {
      const decision = str(p, "decision");
      if (decision !== "APPROVE" && decision !== "REJECT") throw new ConsoleError(400, "BAD_PARAMS", "decision must be APPROVE or REJECT.");
      return { requestId: str(p, "requestId"), decision, confirmFutureAppointments: p.confirmFutureAppointments === true };
    }
  }
}

/** Who may request this kind (owner-level changes: an owner). */
function mayRequest(role: PlatformRole, kind: DangerousKind, p: P): boolean {
  if (!may(role, "APPROVE")) return false;
  if (kind === "MEMBER_GRANT_PRIVILEGED" && p.role === "PLATFORM_OWNER") return may(role, "MANAGE_OWNERS");
  return true;
}

const setSwitch = (tx: Prisma.TransactionClient, key: string, enabled: boolean, userId: string) =>
  tx.platformSwitch.upsert({ where: { key }, create: { key, enabled, updatedByUserId: userId }, update: { enabled, updatedByUserId: userId } });

/** Runs one approved action. `by`: the approver (or the requester, after the 24-hour wait). */
async function execute(kind: DangerousKind, p: P, by: { userId: string; role: PlatformRole }, id: string): Promise<void> {
  const audit = { actor: by, action: `dangerous.${kind}`, targetType: "PlatformPendingAction", targetId: id };
  switch (kind) {
    case "REAL_DATA_ON": return void (await act(audit, (tx) => setSwitch(tx, "REAL_DATA", true, by.userId)));
    case "PHI_ANTHROPIC_ON": return void (await act(audit, (tx) => setSwitch(tx, "PHI_ANTHROPIC", true, by.userId)));
    case "PHI_VOYAGE_ON": return void (await act(audit, (tx) => setSwitch(tx, "PHI_VOYAGE", true, by.userId)));
    case "AI_RESUME": return void (await act(audit, async (tx) => { await setSwitch(tx, "AI_PAUSED", false, by.userId); }));
    case "ORG_SUSPEND": case "ORG_OFFBOARD":
      return void (await act({ ...audit, targetType: "Organization", targetId: String(p.organizationId) }, (tx) =>
        tx.organization.update({ where: { id: String(p.organizationId) }, data: kind === "ORG_SUSPEND" ? { status: "SUSPENDED", suspendedAt: new Date() } : { status: "DEACTIVATED", deactivatedAt: new Date() } })));
    case "MEMBER_GRANT_PRIVILEGED":
      return void (await act({ ...audit, targetType: "User", targetId: String(p.userId) }, (tx) =>
        tx.platformMember.upsert({ where: { userId: String(p.userId) }, create: { userId: String(p.userId), role: p.role as PlatformRole, createdByUserId: by.userId }, update: { role: p.role as PlatformRole, removedAt: null } })));
    case "MEMBER_REMOVE_PRIVILEGED":
      return void (await act({ ...audit, targetType: "PlatformMember", targetId: String(p.memberId) }, (tx) =>
        tx.platformMember.update({ where: { id: String(p.memberId) }, data: { removedAt: new Date() } })));
    // The rest go through their own services (their own transactions, events and audit), then the console's record.
    case "EXTERNAL_KNOWLEDGE_ON": {
      const m = await loadActorMemberships(by.userId, "AAROGYA_ADMIN");
      const scope = { scope: "ORGANIZATION" as const, organizationId: String(p.organizationId) };
      await setOverride(m, { ...scope, key: "ai.knowledge.external_providers", value: "true", reason: `platform console action ${id}` });
      await publishOverride(m, { ...scope, key: "ai.knowledge.external_providers", reason: `platform console action ${id}` });
      break;
    }
    case "ANNOUNCE_ALL": await sendAnnouncement(by, String(p.announcementId), true); break;
    case "STAFF_MFA_RESET": {
      const pending = await prisma.platformPendingAction.findUnique({ where: { id }, select: { requestedByUserId: true } });
      await executeMfaReset(String(p.userId), { via: "PLATFORM", requestedBy: pending?.requestedByUserId ?? by.userId, approvedBy: by.userId, requestId: id });
      break;
    }
    case "FLAG_ON_DANGEROUS": await setFlag(by, String(p.flagKey), String(p.organizationId), true, true); break;
    case "LANGUAGE_ON": await setLanguageSwitch({ userId: by.userId }, { language: p.language, enabled: true, evaluationId: p.evaluationId, reason: `platform console action ${id}` }); break;
    case "CLINICAL_SIGNOFF_RECORD": await recordClinicalSignOff({ userId: by.userId }, { advisorName: p.advisorName, reference: p.reference, signedOffAt: p.signedOffAt }); break;
    case "CLINICAL_SIGNOFF_REVOKE": await revokeClinicalSignOff({ userId: by.userId }, String(p.signOffId), { reason: p.revokeReason }); break;
    case "FACILITY_TIME_ZONE": await decideTimeZoneChange({ userId: by.userId } as never, String(p.requestId), { decision: p.decision, note: `platform console action ${id}`, confirmFutureAppointments: p.confirmFutureAppointments }); break;
  }
  await recordOutside({ ...audit, outcome: "DONE" });
}

/** Decision 2b: step-up through the authenticator provider (sessionControl.ts), a fresh code each time. */
async function freshCode(actor: ConsoleActor, code: unknown) {
  if (!(await stepUpVerified(actor.userId, code))) throw new ConsoleError(403, "REAUTH", "Enter a current code from your authenticator app.");
}

async function notifyAll(subject: string, text: string) {
  for (const m of await consoleMembers()) await sendEmail({ to: m.email, subject, text }).catch((err) => logError("platform.notify", err));
}
async function notifyOne(to: string, subject: string, text: string) {
  await sendEmail({ to, subject, text }).catch((err) => logError("platform.notify", err));
}

/** The dangerous kind and its validated parameters (also what a passkey step-up is bound to). */
export function prepareDangerous(kind: unknown, params: unknown): { kind: DangerousKind; params: P } {
  if (typeof kind !== "string" || !(DANGEROUS_KINDS as readonly string[]).includes(kind)) throw new ConsoleError(400, "BAD_KIND");
  return { kind: kind as DangerousKind, params: validate(kind as DangerousKind, (params && typeof params === "object" ? params : {}) as P) };
}

/** Command centre §16.2: which path a request takes, from the live membership (never a stored setting). */
export async function dangerousMode(actor: Pick<ConsoleActor, "userId">, kind: DangerousKind): Promise<"TWO_PERSON" | "SINGLE_OWNER" | "SINGLE_OWNER_INSTANT"> {
  if ((await otherApprovers(actor.userId)).length > 0) return "TWO_PERSON";
  return SINGLE_OWNER_GUARDED.has(kind) ? "SINGLE_OWNER" : "SINGLE_OWNER_INSTANT";
}

export async function requestDangerous(actor: ConsoleActor, kind: unknown, params: unknown, reason: unknown, code: unknown, passkey?: unknown) {
  const { kind: k, params: p } = prepareDangerous(kind, params);
  if (typeof reason !== "string" || reason.trim().length < 10) throw new ConsoleError(400, "REASON", "Give a reason (10 characters or more).");
  if (!mayRequest(actor.role, k, p)) throw new ConsoleError(403, "ROLE", "Your console role can't request this.");
  const mode = await dangerousMode(actor, k);
  const why = reason.trim();
  await freshCode(actor, code);

  if (mode === "SINGLE_OWNER_INSTANT") {
    // Not on the single-owner list: the owner acts at once, after the fresh code (audited as the dangerous kind).
    const row = await act({ actor, action: `dangerous.${k}`, targetType: "PlatformPendingAction", reason: why, outcome: "APPROVED" }, (tx) =>
      tx.platformPendingAction.create({ data: { kind: k, params: p as Prisma.InputJsonValue, reason: why.slice(0, 500), requestedByUserId: actor.userId, mode, status: "EXECUTED", decidedByUserId: actor.userId, decidedAt: new Date(), executedAt: new Date() } }));
    try { await execute(k, p, actor, row.id); }
    catch (err) {
      await act({ actor, action: `dangerous.${k}`, targetType: "PlatformPendingAction", targetId: row.id, outcome: "FAILED" }, (tx) =>
        tx.platformPendingAction.update({ where: { id: row.id }, data: { status: "FAILED", failure: (err as { code?: string }).code ?? (err as Error).name } }));
      throw err;
    }
    return { id: row.id, executeAfter: null, mode };
  }

  let passkeyCredentialId: string | null = null;
  if (mode === "SINGLE_OWNER") passkeyCredentialId = await verifyStepUp(actor, k, p, passkey);
  const executeAfter = mode === "SINGLE_OWNER" ? new Date(Date.now() + SINGLE_OWNER_WAIT_MS) : null;
  const row = await prisma.$transaction(async (tx) => {
    const r = await tx.platformPendingAction.create({ data: { kind: k, params: p as Prisma.InputJsonValue, reason: why.slice(0, 500), requestedByUserId: actor.userId, executeAfter, mode, passkeyCredentialId, ownerNotifiedAt: mode === "SINGLE_OWNER" ? new Date() : null } });
    await record(tx, { actor, action: `dangerous.${k}`, targetType: "PlatformPendingAction", targetId: r.id, reason: why, outcome: "REQUESTED" });
    return r;
  });
  if (mode === "SINGLE_OWNER") {
    await notifyOne(actor.email, `Aarogya console: ${k} runs in 1 hour unless you cancel it`,
      `You requested ${k} in the Aarogya platform console, confirmed with your passkey and authenticator code.\n\nIt runs after ${executeAfter!.toISOString()} unless it is cancelled. To cancel, sign in to the console: Approvals.\n\nIf this wasn't you, sign in and cancel it now, then follow RUNBOOK §12.\n`);
  } else {
    await notifyAll(`Aarogya console: ${k} waits for a second approver`,
      `${actor.displayName} requested ${k} in the Aarogya platform console.\nReason: ${why.slice(0, 300)}\n\nA different owner or admin must approve it in the console before anything changes.\n`);
  }
  return { id: row.id, executeAfter, mode };
}

export async function approveDangerous(actor: ConsoleActor, id: string, code: unknown) {
  if (!may(actor.role, "APPROVE")) throw new ConsoleError(403, "ROLE");
  const a = await prisma.platformPendingAction.findUnique({ where: { id } });
  if (!a || a.status !== "PENDING") throw new ConsoleError(404, "NOT_PENDING");
  if (a.requestedByUserId === actor.userId) throw new ConsoleError(403, "SAME_PERSON", "A different owner or admin must approve.");
  if (a.kind === "MEMBER_GRANT_PRIVILEGED" && (a.params as P).role === "PLATFORM_OWNER" && !may(actor.role, "MANAGE_OWNERS")) throw new ConsoleError(403, "ROLE", "An owner must approve a new owner.");
  await freshCode(actor, code);
  // Claim it (once), then run it.
  await act({ actor, action: `dangerous.${a.kind}`, targetType: "PlatformPendingAction", targetId: id, outcome: "APPROVED" }, async (tx) => {
    const claimed = await tx.platformPendingAction.updateMany({ where: { id, status: "PENDING" }, data: { status: "EXECUTED", decidedByUserId: actor.userId, decidedAt: new Date(), executedAt: new Date() } });
    if (!claimed.count) throw new ConsoleError(409, "NOT_PENDING");
  });
  try { await execute(a.kind as DangerousKind, a.params as P, actor, id); }
  catch (err) {
    await act({ actor, action: `dangerous.${a.kind}`, targetType: "PlatformPendingAction", targetId: id, outcome: "FAILED" }, (tx) =>
      tx.platformPendingAction.update({ where: { id }, data: { status: "FAILED", failure: (err as { code?: string }).code ?? (err as Error).name } }));
    throw err;
  }
}

export async function cancelDangerous(actor: ConsoleActor, id: string) {
  if (!may(actor.role, "SUPPORT")) throw new ConsoleError(403, "ROLE"); // a viewer cancels nothing (and requesters are owners or admins)
  const a = await prisma.platformPendingAction.findUnique({ where: { id } });
  if (!a || a.status !== "PENDING") throw new ConsoleError(404, "NOT_PENDING");
  if (a.requestedByUserId !== actor.userId && !may(actor.role, "SUPPORT")) throw new ConsoleError(403, "ROLE");
  await prisma.$transaction(async (tx) => {
    const r = await tx.platformPendingAction.updateMany({ where: { id, status: "PENDING" }, data: { status: "CANCELLED", decidedByUserId: actor.userId, decidedAt: new Date() } });
    if (!r.count) throw new ConsoleError(409, "NOT_PENDING");
    await record(tx, { actor, action: `dangerous.${a.kind}`, targetType: "PlatformPendingAction", targetId: id, outcome: "CANCELLED" });
  });
}

/** The tick: actions past their wait (1 hour single-owner; 24 hours for rows requested before the command centre) run,
 *  as their requester, unless cancelled meanwhile. A single-owner action emails its owner when it has run. */
export async function runDueActions(now = new Date()): Promise<number> {
  const due = await prisma.platformPendingAction.findMany({ where: { status: "PENDING", executeAfter: { lte: now } }, take: 20 });
  let ran = 0;
  for (const a of due) {
    const member = await prisma.platformMember.findUnique({ where: { userId: a.requestedByUserId }, select: { role: true, removedAt: true } });
    const live = !!member && !member.removedAt;
    const claimed = await act({ actor: member ? { userId: a.requestedByUserId, role: member.role } : null, action: `dangerous.${a.kind}`, targetType: "PlatformPendingAction", targetId: a.id, outcome: live ? "APPROVED" : "CANCELLED" }, (tx) =>
      tx.platformPendingAction.updateMany({ where: { id: a.id, status: "PENDING" }, data: live ? { status: "EXECUTED", executedAt: now } : { status: "CANCELLED", decidedAt: now, failure: "REQUESTER_REMOVED" } }));
    if (!claimed.count || !member || !live) continue;
    try {
      await execute(a.kind as DangerousKind, a.params as P, { userId: a.requestedByUserId, role: member.role }, a.id); ran += 1;
      if (a.mode === "SINGLE_OWNER") {
        const owner = await prisma.user.findUnique({ where: { id: a.requestedByUserId }, select: { email: true } });
        if (owner) await notifyOne(owner.email, `Aarogya console: ${a.kind} has run`, `The ${a.kind} you requested in the Aarogya platform console ran at ${now.toISOString()}, after its 1-hour wait.\n\nIf this wasn't you, sign in to the console and follow RUNBOOK §12.\n`);
        await prisma.platformPendingAction.update({ where: { id: a.id }, data: { executedNotifiedAt: new Date() } });
      }
    }
    catch (err) {
      await act({ actor: { userId: a.requestedByUserId, role: member.role }, action: `dangerous.${a.kind}`, targetType: "PlatformPendingAction", targetId: a.id, outcome: "FAILED" }, (tx) =>
        tx.platformPendingAction.update({ where: { id: a.id }, data: { status: "FAILED", failure: (err as { code?: string }).code ?? (err as Error).name } }));
      logError("platform.dueAction", err);
    }
  }
  return ran;
}

/** An audit row and its event on their own (an action whose change ran in its service's own transaction). */
async function recordOutside(r: ConsoleActionRecord): Promise<void> {
  await prisma.$transaction((tx) => record(tx, r));
}
