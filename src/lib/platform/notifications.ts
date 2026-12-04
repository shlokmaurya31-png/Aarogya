import { readFile } from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/db";

/**
 * Command centre §17.4: the notifications centre. Computed, not stored: alerts (dead letters, an old outbox event,
 * open incidents, console lockouts), pending dangerous actions with their countdown, scheduled reports ready, npm
 * audit waivers expiring within 14 days, and launch checklist items due within 7 days. Ids are stable, so a member's
 * read marks (their preferences) survive refreshes. Counts and console links only: never patient data.
 */
export interface Notice { id: string; kind: "alert" | "approval" | "report" | "waiver" | "checklist"; tone: "bad" | "warn" | "info"; title: string; detail?: string; href: string; at: string }

async function waivers(): Promise<{ package: string; reviewBy: string; owner?: string }[]> {
  try { return (JSON.parse(await readFile(path.join(process.cwd(), "security", "audit-waivers.json"), "utf8")).waivers ?? []) as { package: string; reviewBy: string; owner?: string }[]; } catch { return []; }
}

export async function notices(now = new Date()): Promise<Notice[]> {
  const day = 86_400_000;
  const [dead, oldest, incidents, pending, reports, items, lockouts, ws] = await Promise.all([
    prisma.domainEventOutbox.count({ where: { status: "DEAD_LETTER" } }),
    prisma.domainEventOutbox.findFirst({ where: { status: { in: ["PENDING", "RETRY"] }, bulk: false }, orderBy: { seq: "asc" }, select: { recordedAt: true } }),
    prisma.platformIncident.findMany({ where: { status: "OPEN" }, select: { id: true, title: true, severity: true, declaredAt: true }, take: 10 }),
    prisma.platformPendingAction.findMany({ where: { status: "PENDING" }, select: { id: true, kind: true, mode: true, executeAfter: true, requestedAt: true }, take: 20 }),
    prisma.platformReport.findMany({ where: { scheduleId: { not: null }, createdAt: { gte: new Date(now.getTime() - 7 * day) } }, orderBy: { createdAt: "desc" }, select: { id: true, template: true, createdAt: true }, take: 10 }),
    prisma.launchItem.findMany({ where: { status: { in: ["OPEN", "IN_PROGRESS", "BLOCKED"] }, dueAt: { lte: new Date(now.getTime() + 7 * day) } }, select: { id: true, title: true, dueAt: true, blocking: true }, take: 20 }),
    prisma.auditEvent.count({ where: { type: "platform.console.locked", createdAt: { gte: new Date(now.getTime() - day) } } }),
    waivers(),
  ]);
  const out: Notice[] = [];
  if (dead) out.push({ id: `alert:dead:${dead}`, kind: "alert", tone: "bad", title: `${dead} dead-lettered event${dead === 1 ? "" : "s"}`, href: "/console/spine?status=DEAD_LETTER", at: now.toISOString() });
  if (oldest && now.getTime() - oldest.recordedAt.getTime() > 15 * 60_000) out.push({ id: `alert:outbox:${oldest.recordedAt.getTime()}`, kind: "alert", tone: "warn", title: `Outbox: oldest live event waiting ${Math.round((now.getTime() - oldest.recordedAt.getTime()) / 60_000)} min`, href: "/console/spine", at: oldest.recordedAt.toISOString() });
  for (const i of incidents) out.push({ id: `alert:incident:${i.id}`, kind: "alert", tone: "bad", title: `${i.severity} incident open: ${i.title}`, href: "/console/incidents", at: i.declaredAt.toISOString() });
  if (lockouts) out.push({ id: `alert:lockout:${now.toISOString().slice(0, 10)}:${lockouts}`, kind: "alert", tone: "bad", title: `${lockouts} console lockout${lockouts === 1 ? "" : "s"} in 24 hours`, href: "/console/security", at: now.toISOString() });
  for (const p of pending) {
    const mins = p.executeAfter ? Math.max(0, Math.round((p.executeAfter.getTime() - now.getTime()) / 60_000)) : null;
    out.push({ id: `approval:${p.id}`, kind: "approval", tone: "warn", title: p.mode === "SINGLE_OWNER" ? `${p.kind} runs in ${mins} min unless cancelled` : `${p.kind} waits for a second approver`, detail: p.mode === "SINGLE_OWNER" ? "Single owner: confirmed with a passkey. Cancel it from Approvals if it wasn't you." : undefined, href: "/console/approvals", at: p.requestedAt.toISOString() });
  }
  for (const r of reports) out.push({ id: `report:${r.id}`, kind: "report", tone: "info", title: `Scheduled report ready: ${r.template.replace(/_/g, " ").toLowerCase()}`, href: `/console/reports/${r.id}`, at: r.createdAt.toISOString() });
  for (const w of ws) {
    const due = new Date(`${w.reviewBy}T00:00:00Z`);
    if (Number.isFinite(due.getTime()) && due.getTime() - now.getTime() < 14 * day) out.push({ id: `waiver:${w.package}:${w.reviewBy}`, kind: "waiver", tone: due < now ? "bad" : "warn", title: `npm audit waiver for ${w.package} ${due < now ? "expired" : "expires"} ${w.reviewBy}`, detail: w.owner, href: "/console/security", at: due.toISOString() });
  }
  for (const i of items) out.push({ id: `checklist:${i.id}:${i.dueAt?.toISOString().slice(0, 10)}`, kind: "checklist", tone: i.dueAt && i.dueAt < now ? "bad" : "warn", title: `${i.blocking ? "Blocking: " : ""}${i.title} ${i.dueAt && i.dueAt < now ? "overdue" : "due"} ${i.dueAt?.toISOString().slice(0, 10)}`, href: "/console/launch", at: (i.dueAt ?? now).toISOString() });
  return out;
}
