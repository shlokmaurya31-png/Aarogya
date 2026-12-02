import type { PlatformRole, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { decideVerification } from "@/lib/doctors/verification";
import { provisionOrganization } from "@/lib/enterprise/provisioning";
import { loadActorMemberships } from "@/lib/auth/tenantContext";
import { ConsoleError, may, type ConsoleActor } from "./access";
import { consoleEvent, writeAuditRow, type ConsoleActionRecord, type ConsoleOutcome } from "./audit";
import { emitDomainEvent } from "@/lib/events/emit";
import { checkFacilityAiChange, writeFacilityAiSwitch } from "@/lib/ai/facilitySwitch";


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
 * Platform console (docs/PLATFORM_CONSOLE_DESIGN.md §5): the actions that need one person. Each is one transaction with
 * its PlatformAuditLog row and PlatformActionRecorded event (audit.ts). The dangerous ones are actions.ts.
 */
const need = (actor: ConsoleActor, cap: "CHANGE" | "SUPPORT") => { if (!may(actor.role, cap)) throw new ConsoleError(403, "ROLE", "Your console role can't do this."); };
const reasonOf = (r: unknown) => { if (typeof r !== "string" || r.trim().length < 5) throw new ConsoleError(400, "REASON", "Give a reason."); return r.trim().slice(0, 500); };
const setSwitch = (key: string, enabled: boolean, userId: string) => (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) =>
  tx.platformSwitch.upsert({ where: { key }, create: { key, enabled, updatedByUserId: userId }, update: { enabled, updatedByUserId: userId } });

// ── Switches that only make things safer act at once ──
/** The global AI kill switch: pausing is immediate (resuming is two-person: AI_RESUME). */
export async function pauseAi(actor: ConsoleActor, reason: unknown) {
  need(actor, "CHANGE");
  await act({ actor, action: "switch.AI_PAUSED.on", reason: reasonOf(reason) }, setSwitch("AI_PAUSED", true, actor.userId));
}
export async function setMaintenance(actor: ConsoleActor, on: boolean, reason: unknown) {
  need(actor, "CHANGE");
  await act({ actor, action: `switch.MAINTENANCE.${on ? "on" : "off"}`, reason: reasonOf(reason) }, setSwitch("MAINTENANCE", on, actor.userId));
}
/** Turning a data switch off is immediate; turning it on is two-person (actions.ts). */
export async function switchOff(actor: ConsoleActor, key: unknown, reason: unknown) {
  need(actor, "CHANGE");
  if (key !== "REAL_DATA" && key !== "PHI_ANTHROPIC" && key !== "PHI_VOYAGE") throw new ConsoleError(400, "BAD_KEY");
  await act({ actor, action: `switch.${key}.off`, reason: reasonOf(reason) }, setSwitch(key, false, actor.userId));
}

// ── Platform members: support and viewer (owners and admins are two-person) ──
export async function addMember(actor: ConsoleActor, email: unknown, role: unknown) {
  need(actor, "CHANGE");
  if (role !== "PLATFORM_SUPPORT" && role !== "PLATFORM_VIEWER") throw new ConsoleError(400, "BAD_ROLE", "Owners and admins are granted through a two-person request.");
  const user = typeof email === "string" ? await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() }, select: { id: true, role: true } }) : null;
  if (!user || user.role !== "AAROGYA_ADMIN") throw new ConsoleError(400, "NOT_PLATFORM_ACCOUNT", "Only an Aarogya platform account can join the console (create one with the CLI).");
  await act({ actor, action: "member.add", targetType: "User", targetId: user.id }, (tx) =>
    tx.platformMember.upsert({ where: { userId: user.id }, create: { userId: user.id, role: role as PlatformRole, createdByUserId: actor.userId }, update: { role: role as PlatformRole, removedAt: null } }));
}
export async function removeMember(actor: ConsoleActor, memberId: string) {
  need(actor, "CHANGE");
  const m = await prisma.platformMember.findUnique({ where: { id: memberId }, select: { role: true, userId: true } });
  if (!m) throw new ConsoleError(404, "NOT_FOUND");
  if (m.role === "PLATFORM_OWNER" || m.role === "PLATFORM_ADMIN") throw new ConsoleError(400, "PRIVILEGED", "Removing an owner or admin is a two-person request.");
  await act({ actor, action: "member.remove", targetType: "PlatformMember", targetId: memberId }, async (tx) => {
    await tx.platformMember.update({ where: { id: memberId }, data: { removedAt: new Date() } });
    await tx.userSession.updateMany({ where: { userId: m.userId, revokedAt: null }, data: { revokedAt: new Date() } });
  });
}
export async function revokeConsoleSession(actor: ConsoleActor, sessionId: string) {
  need(actor, "CHANGE");
  const s = await prisma.userSession.findUnique({ where: { id: sessionId }, select: { userId: true, user: { select: { platformMember: { select: { id: true } } } } } });
  if (!s?.user.platformMember) throw new ConsoleError(404, "NOT_FOUND");
  await act({ actor, action: "session.revoke", targetType: "UserSession", targetId: sessionId }, (tx) => tx.userSession.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } }));
}

// ── Hospital admin accounts: lock, unlock, reset MFA (never what they see) ──
async function hospitalAdmin(userId: string) {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true } });
  if (!u || u.role !== "HOSPITAL_ADMIN") throw new ConsoleError(404, "NOT_FOUND");
  return u;
}
export async function lockHospitalAdmin(actor: ConsoleActor, userId: string, locked: boolean, reason: unknown) {
  need(actor, "SUPPORT");
  await hospitalAdmin(userId);
  await act({ actor, action: locked ? "hospitalAdmin.lock" : "hospitalAdmin.unlock", targetType: "User", targetId: userId, reason: reasonOf(reason) }, async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { lockedAt: locked ? new Date() : null, ...(locked ? { tokenVersion: { increment: 1 } } : {}) } });
    if (locked) await tx.userSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  });
}
export async function resetHospitalAdminMfa(actor: ConsoleActor, userId: string, reason: unknown) {
  need(actor, "SUPPORT");
  await hospitalAdmin(userId);
  await act({ actor, action: "hospitalAdmin.mfaReset", targetType: "User", targetId: userId, reason: reasonOf(reason) }, (tx) =>
    tx.user.update({ where: { id: userId }, data: { mfaTotpSecret: null, mfaTotpKeyVersion: null, mfaTotpPending: null, mfaTotpPendingKeyVersion: null, mfaEnabledAt: null, mfaLastStep: null } }));
}

// ── RAG Phase 8b, decision 2d: a facility's AI switch (console admins; on only while the platform-wide switch is on) ──
export async function setFacilityAi(actor: ConsoleActor, facilityId: string, enabled: unknown, reason: unknown) {
  need(actor, "CHANGE");
  const c = await checkFacilityAiChange(facilityId, { enabled, reason });
  await act({ actor, action: c.enabled ? "facility.ai.on" : "facility.ai.off", targetType: "Facility", targetId: facilityId, reason: c.reason },
    (tx) => writeFacilityAiSwitch(tx, { facilityId, ...c, userId: actor.userId, via: "CONSOLE" }));
}

// ── Patient accounts (support): by exact id or full phone, a typed reason each time, no clinical content ──
export const maskPhone = (p: string | null | undefined) => (p ? `••••••${p.replace(/\D/g, "").slice(-4)}` : null);
export interface PatientAccountView {
  personId: string; status: string; phone: string | null; phoneVerified: boolean; accounts: number; links: number;
  householdMemberships: number; closedAt: string | null; purgeAfter: string | null; createdAt: string;
}
export async function lookupPatientAccount(actor: ConsoleActor, q: { personId?: unknown; phone?: unknown; reason?: unknown }): Promise<PatientAccountView | null> {
  need(actor, "SUPPORT");
  const reason = reasonOf(q.reason);
  let personId: string | null = null;
  if (typeof q.personId === "string" && /^[a-z0-9]{20,40}$/.test(q.personId.trim())) personId = q.personId.trim();
  else if (typeof q.phone === "string") {
    const digits = q.phone.replace(/\D/g, "");
    if (digits.length < 10) throw new ConsoleError(400, "EXACT_ONLY", "Look up by the full phone number or the exact person id.");
    const variants = [digits, `+${digits}`, `+91${digits.slice(-10)}`, digits.slice(-10)];
    const c = await prisma.personContact.findFirst({ where: { kind: "PHONE", status: "ACTIVE", value: { in: variants } }, select: { personId: true } });
    personId = c?.personId ?? null;
  } else throw new ConsoleError(400, "EXACT_ONLY", "Look up by the full phone number or the exact person id.");
  await recordOutside({ actor, action: "patient.lookup", targetType: "Person", targetId: personId ?? undefined, reason, outcome: personId ? "DONE" : "REFUSED" });
  if (!personId) return null;
  const p = await prisma.person.findUnique({
    where: { id: personId },
    select: { id: true, status: true, closedAt: true, purgeAfter: true, createdAt: true, contacts: { where: { kind: "PHONE", status: "ACTIVE" }, select: { value: true, verifiedAt: true }, take: 1 }, _count: { select: { accounts: true, links: true } } },
  });
  if (!p) return null;
  const households = await prisma.householdMember.count({ where: { personId } }).catch(() => 0);
  return { personId: p.id, status: p.status, phone: maskPhone(p.contacts[0]?.value), phoneVerified: !!p.contacts[0]?.verifiedAt, accounts: p._count.accounts, links: p._count.links, householdMemberships: households, closedAt: p.closedAt?.toISOString() ?? null, purgeAfter: p.purgeAfter?.toISOString() ?? null, createdAt: p.createdAt.toISOString() };
}
export async function setPatientLocked(actor: ConsoleActor, personId: string, locked: boolean, reason: unknown) {
  need(actor, "SUPPORT");
  await act({ actor, action: locked ? "patient.lock" : "patient.unlock", targetType: "Person", targetId: personId, reason: reasonOf(reason) }, async (tx) => {
    const r = await tx.person.updateMany({ where: { id: personId, status: locked ? "ACTIVE" : "LOCKED" }, data: { status: locked ? "LOCKED" : "ACTIVE" } });
    if (!r.count) throw new ConsoleError(409, "STATE", locked ? "Only an active account can be locked." : "Only a locked account can be unlocked.");
    if (locked) {
      const users = (await tx.personAccount.findMany({ where: { personId }, select: { userId: true } })).map((a) => a.userId);
      await tx.userSession.updateMany({ where: { userId: { in: users }, revokedAt: null }, data: { revokedAt: new Date() } });
    }
  });
}
/** Within the grace period: cancel the closure (reopen), or confirm it (purge at the next tick). */
export async function decideClosure(actor: ConsoleActor, personId: string, decision: unknown, reason: unknown) {
  need(actor, "SUPPORT");
  if (decision !== "CANCEL" && decision !== "CONFIRM") throw new ConsoleError(400, "BAD_DECISION");
  const p = await prisma.person.findUnique({ where: { id: personId }, select: { status: true, purgeAfter: true, purgedAt: true } });
  if (!p || p.status !== "CLOSED" || p.purgedAt || !p.purgeAfter || p.purgeAfter <= new Date()) throw new ConsoleError(409, "NOT_IN_GRACE", "This account isn't in its closure grace period.");
  await act({ actor, action: decision === "CANCEL" ? "patient.closure.cancel" : "patient.closure.confirm", targetType: "Person", targetId: personId, reason: reasonOf(reason) }, (tx) =>
    tx.person.update({ where: { id: personId }, data: decision === "CANCEL" ? { status: "ACTIVE", closedAt: null, purgeAfter: null } : { purgeAfter: new Date() } }));
}

// ── Doctors and hospitals ──
export async function decideDoctor(actor: ConsoleActor, caseId: string, body: { decision?: unknown; reasonCode?: unknown; registrationYear?: unknown }) {
  need(actor, "SUPPORT");
  const r = await decideVerification(actor.userId, caseId, body);
  await recordOutside({ actor, action: "doctor.verification.decide", targetType: "DoctorVerificationCase", targetId: caseId, reason: typeof body.reasonCode === "string" ? body.reasonCode : undefined, outcome: "DONE" });
  return r;
}
/** A new organisation, its first facility, and its first hospital admin (an existing HOSPITAL_ADMIN account, by email). */
export async function onboardHospital(actor: ConsoleActor, input: { organization: { name: string; slug: string }; facility: { name: string; slug: string }; adminEmail: string }) {
  need(actor, "CHANGE");
  if (!input.organization.name || !input.organization.slug || !input.facility.name || !input.facility.slug) throw new ConsoleError(400, "FIELDS", "Name and short name for the organisation and the facility are required.");
  const admin = await prisma.user.findUnique({ where: { email: input.adminEmail.trim().toLowerCase() }, select: { id: true, role: true } });
  if (!admin || admin.role !== "HOSPITAL_ADMIN") throw new ConsoleError(400, "ADMIN", "The first admin must be an existing hospital admin account (invite one first).");
  const m = await loadActorMemberships(actor.userId, "AAROGYA_ADMIN");
  const r = await provisionOrganization(m, { organization: input.organization, facility: input.facility, adminUserId: admin.id });
  await recordOutside({ actor, action: "hospital.onboard", targetType: "Organization", targetId: (r as { organization?: { id?: string } })?.organization?.id, outcome: "DONE" });
  return r;
}

// ── Incidents ──
export async function declareIncident(actor: ConsoleActor, title: unknown, severity: unknown) {
  need(actor, "CHANGE");
  if (typeof title !== "string" || title.trim().length < 5) throw new ConsoleError(400, "TITLE");
  if (severity !== "SEV1" && severity !== "SEV2" && severity !== "SEV3") throw new ConsoleError(400, "SEVERITY");
  return act({ actor, action: "incident.declare" }, (tx) => tx.platformIncident.create({ data: { title: title.trim().slice(0, 200), severity, declaredByUserId: actor.userId } }));
}
export async function addIncidentEntry(actor: ConsoleActor, incidentId: string, text: unknown, resolve = false) {
  need(actor, "CHANGE");
  if (typeof text !== "string" || !text.trim()) throw new ConsoleError(400, "TEXT");
  await act({ actor, action: resolve ? "incident.resolve" : "incident.entry", targetType: "PlatformIncident", targetId: incidentId }, async (tx) => {
    await tx.platformIncidentEntry.create({ data: { incidentId, authorUserId: actor.userId, text: text.trim().slice(0, 2000) } });
    if (resolve) await tx.platformIncident.update({ where: { id: incidentId }, data: { status: "RESOLVED", resolvedAt: new Date() } });
  });
}

/** An audit row and its event on their own (an action whose change ran in its service's own transaction). */
async function recordOutside(r: ConsoleActionRecord): Promise<void> {
  await prisma.$transaction((tx) => record(tx, r));
}
