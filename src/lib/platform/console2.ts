import type { Prisma, SupportTicketStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { emitDomainEvent } from "@/lib/events/emit";
import { sendEmail } from "@/lib/email/send";
import { logError } from "@/lib/safeLog";
import { ConsoleError, may, type ConsoleActor } from "./access";
import { consoleEvent, writeAuditRow, type ConsoleActionRecord, type ConsoleOutcome } from "./audit";
import { switchOn } from "./switches";

/**
 * Console 2 (docs/PLATFORM_CONSOLE_DESIGN.md §13): the console's own tables: the pipeline, notes, launch trackers,
 * support tickets, announcements, feature flags, costs and saved views. Every change is a console action: the role
 * checked on the server, one transaction with its append-only audit row and its PlatformActionRecorded event. None of
 * these tables holds patient data; a ticket names an account by id only.
 */
async function record(tx: Prisma.TransactionClient, r: ConsoleActionRecord): Promise<void> {
  await emitDomainEvent(tx, { ...consoleEvent(await writeAuditRow(tx, r), r), type: "PlatformActionRecorded" });
}
async function act<T>(r: Omit<ConsoleActionRecord, "outcome"> & { outcome?: ConsoleOutcome }, change: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => { const out = await change(tx); await record(tx, { ...r, outcome: r.outcome ?? "DONE" }); return out; });
}
const need = (a: Pick<ConsoleActor, "role">, cap: "CHANGE" | "SUPPORT" | "VIEW") => { if (!may(a.role, cap)) throw new ConsoleError(403, "ROLE", "Your console role can't do this."); };
const text = (v: unknown, k: string, max = 500, min = 1) => { if (typeof v !== "string" || v.trim().length < min || v.length > max) throw new ConsoleError(400, "BAD_PARAMS", `${k} is required (${min}–${max} characters).`); return v.trim(); };
const opt = (v: unknown, max = 500) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
/** Command centre §18.8: a lead's expected monthly value, entered in rupees, stored in paise (null when blank). */
const valueMinor = (v: unknown) => { const n = Number(v); return v === null || v === "" || v === undefined || !Number.isFinite(n) || n < 0 || n > 1e9 ? null : Math.round(n * 100); };
const date = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? new Date(v) : null);

// ── exports (§12): every export is recorded, with its reason ──
export async function recordExport(actor: ConsoleActor, view: string, reason: unknown, rows: number) {
  need(actor, "VIEW");
  const why = text(reason, "A reason", 300, 5);
  await act({ actor, action: "export.csv", targetType: "ConsoleView", targetId: view.slice(0, 40), reason: `${why} (${rows} rows)` }, async () => undefined);
}

// ── the pipeline (§14 c) ──
export const LEAD_STAGES = ["LEAD", "CONTACTED", "DEMO", "PILOT_AGREED", "ONBOARDING", "LIVE", "PAUSED", "CHURNED"] as const;
export const ONBOARDING_CHECKLIST = ["contractSigned", "organizationCreated", "firstAdminInvited", "staffTrained", "dataMigrated", "goLiveCheckDone"] as const;
const contactsOf = (v: unknown) => (Array.isArray(v) ? v.slice(0, 10).map((c) => ({ name: opt((c as Record<string, unknown>).name, 120), role: opt((c as Record<string, unknown>).role, 80), email: opt((c as Record<string, unknown>).email, 160), phone: opt((c as Record<string, unknown>).phone, 30) })) : []);

export async function createLead(actor: ConsoleActor, b: Record<string, unknown>) {
  need(actor, "CHANGE");
  const name = text(b.name, "A hospital name", 160);
  return act({ actor, action: "lead.create", targetType: "PlatformLead" }, async (tx) => {
    const lead = await tx.platformLead.create({ data: { name, city: opt(b.city, 80), stateName: opt(b.state, 80), stage: "LEAD", ownerUserId: actor.userId, nextStep: opt(b.nextStep), dueAt: date(b.dueAt), notes: opt(b.notes, 2000), contacts: contactsOf(b.contacts), expectedMonthlyValueMinor: valueMinor(b.valueInr) } });
    await tx.platformLeadEvent.create({ data: { leadId: lead.id, fromStage: null, toStage: "LEAD", byUserId: actor.userId } });
    return lead;
  });
}

export async function updateLead(actor: ConsoleActor, id: string, b: Record<string, unknown>) {
  need(actor, "CHANGE");
  const lead = await prisma.platformLead.findUnique({ where: { id } });
  if (!lead) throw new ConsoleError(404, "NOT_FOUND", "Lead not found.");
  const checklist = { ...(lead.checklist as Record<string, boolean>) };
  if (b.checklist && typeof b.checklist === "object") for (const k of ONBOARDING_CHECKLIST) if (k in (b.checklist as object)) checklist[k] = (b.checklist as Record<string, unknown>)[k] === true;
  // The console's form sends each item as cl_<item> = "yes" | "no".
  for (const k of ONBOARDING_CHECKLIST) if (b[`cl_${k}`] === "yes" || b[`cl_${k}`] === "no") checklist[k] = b[`cl_${k}`] === "yes";
  const toStage = typeof b.stage === "string" && b.stage ? b.stage : lead.stage;
  if (!(LEAD_STAGES as readonly string[]).includes(toStage)) throw new ConsoleError(400, "BAD_PARAMS", "Unknown stage.");
  if (toStage === "LIVE" && toStage !== lead.stage && !ONBOARDING_CHECKLIST.every((k) => checklist[k])) throw new ConsoleError(409, "CHECKLIST", "A hospital moves to live only with the onboarding checklist complete.");
  return act({ actor, action: toStage !== lead.stage ? `lead.stage.${toStage}` : "lead.update", targetType: "PlatformLead", targetId: id, reason: opt(b.note, 300) ?? undefined }, async (tx) => {
    const out = await tx.platformLead.update({ where: { id }, data: {
      stage: toStage, checklist,
      ...(b.valueInr !== undefined ? { expectedMonthlyValueMinor: valueMinor(b.valueInr) } : {}),
      ...(b.nextStep !== undefined ? { nextStep: opt(b.nextStep) } : {}), ...(b.dueAt !== undefined ? { dueAt: date(b.dueAt) } : {}),
      ...(b.notes !== undefined ? { notes: opt(b.notes, 2000) } : {}), ...(b.ownerUserId !== undefined ? { ownerUserId: opt(b.ownerUserId, 40) } : {}),
      ...(b.contacts !== undefined ? { contacts: contactsOf(b.contacts) } : {}), ...(b.organizationId !== undefined ? { organizationId: opt(b.organizationId, 40) } : {}),
    } });
    if (toStage !== lead.stage) await tx.platformLeadEvent.create({ data: { leadId: id, fromStage: lead.stage, toStage, byUserId: actor.userId, note: opt(b.note, 300) } });
    return out;
  });
}

// ── notes on a hospital ──
export async function addNote(actor: ConsoleActor, organizationId: string, t: unknown) {
  need(actor, "SUPPORT");
  const body = text(t, "A note", 2000);
  await act({ actor, action: "hospital.note", targetType: "Organization", targetId: organizationId }, (tx) => tx.platformNote.create({ data: { organizationId, text: body, byUserId: actor.userId } }));
}

// ── launch readiness (§14 h) ──
export const LAUNCH_STATUSES = ["OPEN", "IN_PROGRESS", "DONE", "BLOCKED", "WAIVED"] as const;
export async function updateLaunchItem(actor: ConsoleActor, id: string, b: Record<string, unknown>) {
  need(actor, "CHANGE");
  const item = await prisma.launchItem.findUnique({ where: { id } });
  if (!item) throw new ConsoleError(404, "NOT_FOUND", "Item not found.");
  const change: Record<string, unknown> = {};
  if (typeof b.status === "string" && b.status) { if (!(LAUNCH_STATUSES as readonly string[]).includes(b.status)) throw new ConsoleError(400, "BAD_PARAMS", "Unknown status."); change.status = b.status; }
  if (b.ownerLabel !== undefined && b.ownerLabel !== "") change.ownerLabel = opt(b.ownerLabel, 120);
  if (b.dueAt !== undefined && b.dueAt !== "") change.dueAt = date(b.dueAt);
  if (b.evidenceUrl !== undefined && b.evidenceUrl !== "") { const u = opt(b.evidenceUrl, 500); if (u && !/^https?:\/\/|^docs\//.test(u)) throw new ConsoleError(400, "BAD_PARAMS", "Evidence is a link (https://… or docs/…)."); change.evidenceUrl = u; }
  if (b.reviewer !== undefined && b.reviewer !== "") change.reviewer = opt(b.reviewer, 120);
  if (b.progress !== undefined && b.progress !== "") { const p = Number(b.progress); if (!Number.isInteger(p) || p < 0 || p > 100) throw new ConsoleError(400, "BAD_PARAMS", "Progress is 0 to 100."); change.progress = p; }
  if (b.blocking !== undefined) change.blocking = b.blocking === true;
  if (!Object.keys(change).length) throw new ConsoleError(400, "BAD_PARAMS", "Nothing to change.");
  await act({ actor, action: "launch.update", targetType: "LaunchItem", targetId: id }, async (tx) => {
    await tx.launchItem.update({ where: { id }, data: change });
    await tx.launchItemEvent.create({ data: { itemId: id, byUserId: actor.userId, change: change as Prisma.InputJsonValue } });
  });
}

/** Adds the trackers' items that don't exist yet (keyed per tracker); never touches an item's status or owner. */
export async function syncLaunchItems(actor: ConsoleActor, items: { tracker: string; key: string; title: string; blocking: boolean; evidenceUrl?: string }[]) {
  need(actor, "CHANGE");
  return act({ actor, action: "launch.sync", targetType: "LaunchItem" }, async (tx) => {
    for (const i of items) await tx.launchItem.upsert({ where: { tracker_key: { tracker: i.tracker, key: i.key } }, create: { ...i, status: "OPEN" }, update: { title: i.title } });
    return { items: items.length };
  });
}

// ── support tickets (§14 j): account ids only, never clinical content ──
export async function createTicket(actor: ConsoleActor, b: Record<string, unknown>) {
  need(actor, "SUPPORT");
  const subject = text(b.subject, "A subject", 200);
  const source = b.source === "PATIENT" || b.source === "HOSPITAL" ? b.source : "INTERNAL";
  return act({ actor, action: "ticket.create", targetType: "SupportTicket" }, (tx) => tx.supportTicket.create({ data: { subject, source, organizationId: opt(b.organizationId, 40), accountId: opt(b.accountId, 40), status: "OPEN", ownerUserId: actor.userId, tags: Array.isArray(b.tags) ? b.tags.slice(0, 8).map((t) => String(t).slice(0, 30)) : [], slaHours: Number(b.slaHours) > 0 ? Math.min(720, Number(b.slaHours)) : 48 } }));
}
export async function updateTicket(actor: ConsoleActor, id: string, b: Record<string, unknown>) {
  need(actor, "SUPPORT");
  const status = typeof b.status === "string" && ["OPEN", "WAITING", "RESOLVED", "CLOSED"].includes(b.status) ? (b.status as SupportTicketStatus) : undefined;
  const comment = opt(b.comment, 2000);
  await act({ actor, action: status ? `ticket.${status.toLowerCase()}` : "ticket.comment", targetType: "SupportTicket", targetId: id }, async (tx) => {
    await tx.supportTicket.update({ where: { id }, data: { ...(status ? { status, resolvedAt: status === "RESOLVED" || status === "CLOSED" ? new Date() : null } : {}), ...(b.ownerUserId !== undefined ? { ownerUserId: opt(b.ownerUserId, 40) } : {}) } });
    if (comment) await tx.supportTicketEvent.create({ data: { ticketId: id, byUserId: actor.userId, text: comment } });
  });
}

// ── announcements (§14 k): to all hospitals is two-person (ANNOUNCE_ALL) ──
export async function draftAnnouncement(actor: ConsoleActor, b: Record<string, unknown>) {
  need(actor, "CHANGE");
  const title = text(b.title, "A title", 160), body = text(b.body, "A message", 4000);
  const orgs = (Array.isArray(b.organizationIds) ? b.organizationIds.map((x) => String(x)) : typeof b.organizationIds === "string" ? b.organizationIds.split(",") : []).map((x) => x.trim()).filter(Boolean).slice(0, 200);
  const audience = orgs.length ? "ORGANIZATIONS" : "ALL";
  const maintenance = b.maintenance === true || b.maintenance === "yes";
  if (maintenance && !(await switchOn("MAINTENANCE"))) throw new ConsoleError(409, "NOT_IN_MAINTENANCE", "A maintenance notice is sent only while maintenance mode is on.");
  return act({ actor, action: "announcement.draft", targetType: "Announcement" }, (tx) => tx.announcement.create({ data: { title, body, audience, organizationIds: orgs, maintenance, status: "DRAFT", createdByUserId: actor.userId } }));
}

/** Send to chosen hospitals (one person). Sending to ALL goes through the two-person engine (ANNOUNCE_ALL). */
export async function sendAnnouncement(actor: Pick<ConsoleActor, "userId" | "role">, id: string, viaDangerous = false) {
  need(actor, "CHANGE");
  const a = await prisma.announcement.findUnique({ where: { id } });
  if (!a || (a.status !== "DRAFT" && a.status !== "PENDING_APPROVAL")) throw new ConsoleError(409, "STATE", "Only a draft can be sent.");
  if (a.audience === "ALL" && !viaDangerous) throw new ConsoleError(409, "TWO_PERSON", "Sending to every hospital needs a second approver: request it as a dangerous action.");
  const orgIds = a.audience === "ALL" ? undefined : a.organizationIds;
  const admins = await prisma.user.findMany({ where: { role: "HOSPITAL_ADMIN", lockedAt: null, ...(orgIds ? { facilityMemberships: { some: { facility: { organizationId: { in: orgIds } } } } } : {}) }, select: { email: true, hospitalStaffProfile: { select: { id: true } }, facilityMemberships: { select: { facilityId: true }, take: 1 } } });
  await act({ actor, action: "announcement.send", targetType: "Announcement", targetId: id, reason: `${admins.length} hospital admin(s)` }, async (tx) => {
    await tx.announcement.update({ where: { id }, data: { status: "SENT", sentAt: new Date() } });
    for (const u of admins) {
      const staffId = u.hospitalStaffProfile?.id, facilityId = u.facilityMemberships[0]?.facilityId;
      if (staffId && facilityId) await tx.notification.create({ data: { facilityId, recipientStaffId: staffId, type: a.maintenance ? "PLATFORM_MAINTENANCE" : "PLATFORM_ANNOUNCEMENT", category: "SYSTEM", title: a.title, body: a.body } });
    }
  });
  for (const u of admins) await sendEmail({ to: u.email, subject: `Aarogya: ${a.title}`, text: a.body }).catch((err) => logError("console.announcement", err));
  return { sentTo: admins.length };
}

// ── feature flags (§14 m): a dangerous flag is two-person (FLAG_ON_DANGEROUS) ──
export async function defineFlag(actor: ConsoleActor, b: Record<string, unknown>) {
  need(actor, "CHANGE");
  const key = text(b.key, "A flag key", 60);
  if (!/^[a-z][a-z0-9._-]+$/.test(key)) throw new ConsoleError(400, "BAD_PARAMS", "A flag key is lowercase letters, digits, dots, dashes.");
  await act({ actor, action: "flag.define", targetType: "FeatureFlag", targetId: key }, (tx) => tx.featureFlag.upsert({ where: { key }, create: { key, description: text(b.description, "A description", 300), dangerous: b.dangerous === true || b.dangerous === "yes" }, update: { description: text(b.description, "A description", 300) } }));
}
export async function setFlag(actor: Pick<ConsoleActor, "userId" | "role">, key: string, organizationId: string, enabled: boolean, viaDangerous = false) {
  need(actor, "CHANGE");
  const flag = await prisma.featureFlag.findUnique({ where: { key } });
  if (!flag) throw new ConsoleError(404, "NOT_FOUND", "Flag not found.");
  if (flag.dangerous && enabled && !viaDangerous) throw new ConsoleError(409, "TWO_PERSON", "Turning this flag on needs a second approver: request it as a dangerous action.");
  await act({ actor, action: enabled ? "flag.on" : "flag.off", targetType: "FeatureFlag", targetId: `${key}:${organizationId}`.slice(0, 120) }, (tx) => tx.facilityFeature.upsert({ where: { flagKey_organizationId: { flagKey: key, organizationId } }, create: { flagKey: key, organizationId, enabled, byUserId: actor.userId }, update: { enabled, byUserId: actor.userId, at: new Date() } }));
}

// ── costs (§14 i) ──
export async function enterCost(actor: ConsoleActor, b: Record<string, unknown>) {
  need(actor, "CHANGE");
  const month = date(b.month); const amount = Number(b.amountUsd);
  const component = typeof b.component === "string" && ["VERCEL", "SUPABASE", "STORAGE", "AI", "EMAIL", "SMS", "OTHER"].includes(b.component) ? b.component : null;
  const kind = typeof b.kind === "string" && ["ACTUAL", "BUDGET", "FORECAST"].includes(b.kind) ? b.kind : null;
  if (!month || !component || !kind || !Number.isFinite(amount) || amount < 0) throw new ConsoleError(400, "BAD_PARAMS", "Month, component, kind and a non-negative amount are required.");
  const m = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1));
  await act({ actor, action: "cost.enter", targetType: "CostEntry", targetId: `${m.toISOString().slice(0, 7)}:${component}:${kind}` }, (tx) => tx.costEntry.upsert({ where: { month_component_kind: { month: m, component, kind } }, create: { month: m, component, kind, amountUsd: amount, note: opt(b.note, 200), byUserId: actor.userId }, update: { amountUsd: amount, note: opt(b.note, 200), byUserId: actor.userId, at: new Date() } }));
}

// ── saved views (§12): a member's own ──
export async function saveView(actor: ConsoleActor, name: unknown, path: unknown) {
  need(actor, "VIEW");
  const n = text(name, "A name", 60), p = text(path, "A path", 500);
  if (!p.startsWith("/console")) throw new ConsoleError(400, "BAD_PARAMS", "A saved view is a console page.");
  await act({ actor, action: "view.save", targetType: "ConsoleSavedView" }, (tx) => tx.consoleSavedView.upsert({ where: { userId_name: { userId: actor.userId, name: n } }, create: { userId: actor.userId, name: n, path: p }, update: { path: p } }));
}
export async function deleteView(actor: ConsoleActor, id: string) {
  need(actor, "VIEW");
  await act({ actor, action: "view.delete", targetType: "ConsoleSavedView", targetId: id }, (tx) => tx.consoleSavedView.deleteMany({ where: { id, userId: actor.userId } }));
}
