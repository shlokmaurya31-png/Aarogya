import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { emitDomainEvent } from "@/lib/events/emit";
import { sendEmail } from "@/lib/email/send";
import { logError } from "@/lib/safeLog";
import { ConsoleError, may, type ConsoleActor } from "../access";
import { consoleEvent, writeAuditRow, type ConsoleActionRecord } from "../audit";
import { parseFilters, parseRange, type Filters, type Range } from "../metrics/query";
import { buildReport, isTemplate, TEMPLATES, type ReportData, type TemplateId } from "./templates";

/**
 * Command centre §19: generating, archiving, downloading and scheduling internal reports.
 *
 *   generate   built server-side (already suppressed), stored as a new version in PlatformReport, and audited
 *              (report.generate) with its event, in the same transaction as the row
 *   download   PDF or CSV of a stored report: audited (report.download.pdf / .csv) with its event before it is sent
 *   schedule   weekly (Monday 07:00 India time, the last 7 days) or monthly (the 1st, 07:00, the previous month); the
 *              hourly job generates due reports into the archive and emails each recipient that one is READY, with a
 *              link that needs console sign-in. A report is never attached; the email carries no numbers.
 */
type Actor = Pick<ConsoleActor, "userId" | "role"> | null;
async function record(tx: Prisma.TransactionClient, r: ConsoleActionRecord) {
  await emitDomainEvent(tx, { ...consoleEvent(await writeAuditRow(tx, r), r), type: "PlatformActionRecorded" });
}
const FILTER_KEYS = ["organizationId", "facilityId", "state", "city", "language", "role"] as const;
export function cleanFilters(f: unknown): Filters {
  const o = (f && typeof f === "object" ? f : {}) as Record<string, unknown>;
  return Object.fromEntries(FILTER_KEYS.filter((k) => typeof o[k] === "string" && (o[k] as string).length <= 80 && o[k]).map((k) => [k, o[k] as string])) as Filters;
}

export async function generateReport(actor: Actor, template: unknown, range: Range, filters: Filters, scheduleId: string | null = null) {
  // A viewer opens and downloads reports but generates none (generation adds to the archive: a change).
  if (actor && !may(actor.role, "SUPPORT")) throw new ConsoleError(403, "ROLE", "Your console role can open reports but not generate them.");
  if (!isTemplate(template)) throw new ConsoleError(400, "BAD_TEMPLATE", "Unknown report template.");
  if (template === "HOSPITAL_OPERATIONS" && !filters.organizationId) throw new ConsoleError(400, "NEEDS_HOSPITAL", "Choose a hospital for the operations report.");
  const data = await buildReport(template, range, filters);
  return prisma.$transaction(async (tx) => {
    const version = (await tx.platformReport.count({ where: { template, rangeFrom: range.from, rangeTo: range.to } })) + 1;
    const row = await tx.platformReport.create({ data: { template, version, rangeFrom: range.from, rangeTo: range.to, filters: filters as Prisma.InputJsonValue, data: data as unknown as Prisma.InputJsonValue, generatedByUserId: actor?.userId ?? null, scheduleId }, select: { id: true, version: true } });
    await record(tx, { actor, action: "report.generate", targetType: "PlatformReport", targetId: row.id, reason: `${template} v${version}${scheduleId ? " (scheduled)" : ""}`, outcome: "DONE" });
    return row;
  });
}

export async function getReport(id: string) {
  const r = await prisma.platformReport.findUnique({ where: { id } });
  return r ? { ...r, data: r.data as unknown as ReportData, template: r.template as TemplateId } : null;
}

/** A download is recorded before it is sent. */
export async function recordDownload(actor: ConsoleActor, id: string, format: "pdf" | "csv") {
  await prisma.$transaction((tx) => record(tx, { actor, action: `report.download.${format}`, targetType: "PlatformReport", targetId: id, outcome: "DONE" }));
}

export async function archive(take = 200) {
  return prisma.platformReport.findMany({ orderBy: { createdAt: "desc" }, take, select: { id: true, template: true, version: true, rangeFrom: true, rangeTo: true, filters: true, createdAt: true, scheduleId: true, generatedByUserId: true } });
}

/** "This month against last": the two calendar months' reports of a template (generated if missing), for compare. */
export async function monthPair(actor: ConsoleActor, template: unknown, filters: Filters, now = new Date()) {
  if (!isTemplate(template)) throw new ConsoleError(400, "BAD_TEMPLATE");
  const ist = new Date(now.getTime() + 330 * 60_000);
  const thisFrom = `${ist.toISOString().slice(0, 7)}-01`;
  const prevStart = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() - 1, 1));
  const prevEnd = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 0));
  const d = (x: Date) => x.toISOString().slice(0, 10);
  const ranges = [parseRange({ range: "custom", from: d(prevStart), to: d(prevEnd) }, now), parseRange({ range: "custom", from: thisFrom, to: d(ist) }, now)];
  const ids: string[] = [];
  for (const r of ranges) {
    const have = await prisma.platformReport.findFirst({ where: { template, rangeFrom: r.from, rangeTo: r.to }, orderBy: { version: "desc" }, select: { id: true } });
    ids.push(have?.id ?? (await generateReport(actor, template, r, filters)).id);
  }
  return { a: ids[0], b: ids[1] };
}

// ── schedules ──
const IST = 330 * 60_000;
/** The next run: weekly → the next Monday 07:00 IST; monthly → the next 1st, 07:00 IST (strictly after `after`). */
export function nextRun(cadence: "WEEKLY" | "MONTHLY", after: Date): Date {
  const local = new Date(after.getTime() + IST);
  let t: Date;
  if (cadence === "WEEKLY") {
    const daysToMonday = (8 - local.getUTCDay()) % 7;
    t = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + daysToMonday, 7) - IST);
    if (t <= after) t = new Date(t.getTime() + 7 * 86_400_000);
  } else {
    t = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1, 7) - IST);
    if (t <= after) t = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1, 7) - IST);
  }
  return t;
}
/** A schedule's range at run time: the last 7 India days, or the previous calendar month. */
export function scheduledRange(cadence: "WEEKLY" | "MONTHLY", at: Date): Range {
  if (cadence === "WEEKLY") return parseRange({ range: "7d" }, new Date(at.getTime() - 86_400_000));
  const local = new Date(at.getTime() + IST);
  const from = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - 1, 1)), to = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 0));
  return parseRange({ range: "custom", from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) }, at);
}

export async function createSchedule(actor: ConsoleActor, b: Record<string, unknown>) {
  if (!may(actor.role, "CHANGE")) throw new ConsoleError(403, "ROLE", "Your console role can't schedule reports.");
  if (!isTemplate(b.template)) throw new ConsoleError(400, "BAD_TEMPLATE");
  const cadence = b.cadence === "MONTHLY" ? "MONTHLY" : b.cadence === "WEEKLY" ? "WEEKLY" : null;
  if (!cadence) throw new ConsoleError(400, "BAD_PARAMS", "Weekly or monthly.");
  const filters = cleanFilters(b.filters);
  if (b.template === "HOSPITAL_OPERATIONS" && !filters.organizationId) throw new ConsoleError(400, "NEEDS_HOSPITAL", "Choose a hospital.");
  const wanted = Array.isArray(b.recipientUserIds) ? b.recipientUserIds.filter((x): x is string => typeof x === "string").slice(0, 20) : [actor.userId];
  // Recipients are console members only (the link needs console sign-in anyway).
  const members = await prisma.platformMember.findMany({ where: { removedAt: null, userId: { in: wanted.length ? wanted : [actor.userId] } }, select: { userId: true } });
  return prisma.$transaction(async (tx) => {
    const s = await tx.platformReportSchedule.create({ data: { template: b.template as string, cadence, filters: filters as Prisma.InputJsonValue, recipientUserIds: members.map((m) => m.userId), nextRunAt: nextRun(cadence, new Date()), createdByUserId: actor.userId }, select: { id: true, nextRunAt: true } });
    await record(tx, { actor, action: "report.schedule.create", targetType: "PlatformReportSchedule", targetId: s.id, reason: `${b.template} ${cadence}`, outcome: "DONE" });
    return s;
  });
}

export async function deleteSchedule(actor: ConsoleActor, id: string) {
  if (!may(actor.role, "CHANGE")) throw new ConsoleError(403, "ROLE");
  await prisma.$transaction(async (tx) => {
    const r = await tx.platformReportSchedule.updateMany({ where: { id, active: true }, data: { active: false } });
    if (!r.count) throw new ConsoleError(404, "NOT_FOUND");
    await record(tx, { actor, action: "report.schedule.delete", targetType: "PlatformReportSchedule", targetId: id, outcome: "DONE" });
  });
}

export const schedules = () => prisma.platformReportSchedule.findMany({ where: { active: true }, orderBy: { nextRunAt: "asc" } });

/** The console's own origin for links in email (the first ADMIN_HOST; https except on localhost). */
export function consoleOrigin(env: Record<string, string | undefined> = process.env): string | null {
  const host = (env.ADMIN_HOST ?? "").split(",")[0].trim();
  if (!host) return null;
  return `${/^(localhost|127\.0\.0\.1|[\w-]+\.localhost)(:|$)/.test(host) ? "http" : "https"}://${host}`;
}

/** The hourly job: each due schedule generates its report into the archive, then tells its recipients it's ready. */
export async function runDueSchedules(now = new Date()): Promise<number> {
  const due = await prisma.platformReportSchedule.findMany({ where: { active: true, nextRunAt: { lte: now } }, take: 10 });
  let ran = 0;
  for (const s of due) {
    // Claim it first (move the next run on), so two ticks never generate it twice.
    const claimed = await prisma.platformReportSchedule.updateMany({ where: { id: s.id, nextRunAt: s.nextRunAt }, data: { nextRunAt: nextRun(s.cadence as "WEEKLY" | "MONTHLY", now), lastRunAt: now } });
    if (!claimed.count) continue;
    try {
      const report = await generateReport(null, s.template, scheduledRange(s.cadence as "WEEKLY" | "MONTHLY", now), parseFilters(s.filters as Record<string, string>), s.id);
      const origin = consoleOrigin();
      const users = await prisma.user.findMany({ where: { id: { in: s.recipientUserIds }, platformMember: { removedAt: null } }, select: { email: true } });
      const title = TEMPLATES[s.template as TemplateId]?.title ?? "Report";
      for (const u of users) {
        await sendEmail({ to: u.email, subject: `Aarogya console: your ${title.toLowerCase()} is ready`,
          text: `Your scheduled ${title.toLowerCase()} is ready in the Aarogya platform console.\n\n${origin ? `Open it (console sign-in required): ${origin}/console/reports/${report.id}` : "Open it from Reports in the console."}\n\nThe report itself is never sent by email.\n` }).catch((err) => logError("console.reportEmail", err));
      }
      ran += 1;
    } catch (err) { logError("console.reportSchedule", err); }
  }
  return ran;
}
