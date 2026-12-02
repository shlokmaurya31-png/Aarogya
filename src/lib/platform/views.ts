import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { failedSignInSummary } from "@/lib/auth/failedSignIns";
import { allSwitches, SWITCH_KEYS } from "./switches";

/**
 * Platform console (docs/PLATFORM_CONSOLE_DESIGN.md §5): what each screen reads. Counts, statuses, identifiers and
 * metadata only: no clinical table's text is selected anywhere in this file, no patient name, and no secret (only
 * whether one is set). The canary crawl (scripts/verify-postgres-platform-console.ts) holds it to that.
 */
const HOSPITAL_ROLES = ["HOSPITAL_ADMIN", "DOCTOR", "NURSE", "LAB_TECHNICIAN", "RADIOLOGY_TECH", "PHARMACIST", "BILLING_STAFF"] as const;
const day = 86_400_000;
const startOfDay = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const startOfMonth = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const usd = (micro: number | bigint | null | undefined) => Number(micro ?? 0) / 1_000_000;

export async function overview() {
  const now = new Date();
  const [orgs, facilities, doctors, staff, persons, cToday, cMonth, outbox, dead, pending, incidents, sessions] = await Promise.all([
    prisma.organization.groupBy({ by: ["status"], _count: true }),
    prisma.facility.count(),
    prisma.doctorProfile.groupBy({ by: ["verificationStatus"], _count: true }),
    prisma.user.count({ where: { role: { in: [...HOSPITAL_ROLES] } } }),
    prisma.person.groupBy({ by: ["status"], _count: true }),
    prisma.aiInteraction.aggregate({ where: { createdAt: { gte: startOfDay(now) } }, _sum: { estimatedCostMicroUsd: true } }),
    prisma.aiInteraction.aggregate({ where: { createdAt: { gte: startOfMonth(now) } }, _sum: { estimatedCostMicroUsd: true } }),
    prisma.domainEventOutbox.count({ where: { status: { in: ["PENDING", "RETRY"] } } }),
    prisma.domainEventOutbox.count({ where: { status: "DEAD_LETTER" } }),
    prisma.platformPendingAction.count({ where: { status: "PENDING" } }),
    prisma.platformIncident.count({ where: { status: "OPEN" } }),
    prisma.userSession.findMany({ where: { lastSeenAt: { gte: new Date(now.getTime() - 7 * day) } }, select: { userId: true }, distinct: ["userId"] }),
  ]);
  const weeks = await prisma.$queryRaw<{ week: Date; persons: bigint }[]>(Prisma.sql`SELECT date_trunc('week', "createdAt") AS week, count(*) AS persons FROM "Person" WHERE "createdAt" >= ${new Date(now.getTime() - 56 * day)} GROUP BY 1 ORDER BY 1`);
  return {
    organizations: Object.fromEntries(orgs.map((o) => [o.status, o._count])), facilities, staff,
    doctors: Object.fromEntries(doctors.map((d) => [d.verificationStatus, d._count])),
    persons: Object.fromEntries(persons.map((p) => [p.status, p._count])),
    signUpsByWeek: weeks.map((w) => ({ week: w.week.toISOString().slice(0, 10), persons: Number(w.persons) })),
    activeAccounts7d: sessions.length,
    aiCostUsd: { today: usd(cToday._sum.estimatedCostMicroUsd), month: usd(cMonth._sum.estimatedCostMicroUsd) },
    health: { outboxWaiting: outbox, deadLettered: dead },
    alerts: { pendingDangerousActions: pending, openIncidents: incidents, deadLettered: dead },
  };
}

export async function hospitals() {
  const orgs = await prisma.organization.findMany({
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, slug: true, status: true, createdAt: true, suspendedAt: true, deactivatedAt: true, facilities: { select: { id: true, name: true, timeZone: true, dataClassification: true } } },
  });
  const facilityIds = orgs.flatMap((o) => o.facilities.map((f) => f.id));
  const [gateways, tz, aiSwitches] = await Promise.all([
    prisma.facilityPaymentGateway.findMany({ where: { facilityId: { in: facilityIds } }, select: { facilityId: true, enabled: true, mode: true } }),
    prisma.facilityTimeZoneChange.findMany({ where: { status: "REQUESTED" }, select: { id: true, facilityId: true, toTimeZone: true, requestedAt: true } }),
    // RAG Phase 8b, decision 2d: facilities with AI turned off.
    prisma.facilityAiSwitch.findMany({ where: { facilityId: { in: facilityIds } }, select: { facilityId: true, enabled: true, changedAt: true, changedVia: true } }),
  ]);
  return { organizations: orgs.map((o) => ({ ...o, facilities: o.facilities.map((f) => ({ ...f, payments: gateways.find((g) => g.facilityId === f.id) ?? null, aiOn: aiSwitches.find((x) => x.facilityId === f.id)?.enabled ?? true })) })), timeZoneRequests: tz };
}

export async function doctorQueue() {
  const cases = await prisma.doctorVerificationCase.findMany({
    where: { status: { in: ["OPEN", "INFO_REQUESTED"] } }, orderBy: { createdAt: "asc" }, take: 100,
    select: { id: true, status: true, createdAt: true, dueAt: true, doctor: { select: { id: true, verificationStatus: true, displayName: true, registrationNumber: true, stateCouncil: true } } },
  });
  const status = await prisma.doctorProfile.groupBy({ by: ["verificationStatus"], _count: true });
  return { cases: cases.map((c) => ({ id: c.id, status: c.status, createdAt: c.createdAt, dueAt: c.dueAt, doctorId: c.doctor.id, doctorName: c.doctor.displayName, registration: `${c.doctor.stateCouncil} ${c.doctor.registrationNumber}`, doctorStatus: c.doctor.verificationStatus })), directory: Object.fromEntries(status.map((s) => [s.verificationStatus, s._count])) };
}

export async function people() {
  const [admins, members] = await Promise.all([
    prisma.user.findMany({ where: { role: "HOSPITAL_ADMIN" }, orderBy: { email: "asc" }, take: 200, select: { id: true, email: true, displayName: true, lockedAt: true, mfaEnabledAt: true } }),
    prisma.platformMember.findMany({ orderBy: { createdAt: "asc" }, select: { id: true, role: true, removedAt: true, createdAt: true, lockedUntil: true, user: { select: { id: true, email: true, displayName: true, mfaEnabledAt: true } } } }),
  ]);
  return {
    hospitalAdmins: admins.map((a) => ({ id: a.id, email: a.email, displayName: a.displayName, locked: !!a.lockedAt, mfa: !!a.mfaEnabledAt })),
    members: members.map((m) => ({ id: m.id, role: m.role, removed: !!m.removedAt, since: m.createdAt, locked: !!(m.lockedUntil && m.lockedUntil > new Date()), userId: m.user.id, email: m.user.email, displayName: m.user.displayName, mfa: !!m.user.mfaEnabledAt })),
  };
}

/** Environment settings shown by value (none of them a secret). */
const SHOWN = ["ADMIN_HOST", "AI_REAL_DATA_ENABLED", "AI_PHI_ALLOWED_ANTHROPIC", "AI_PHI_ALLOWED_VOYAGE", "EVENT_IMPORT_LANE_CONCURRENCY", "EMAIL_PROVIDER", "SMS_PROVIDER", "STORAGE_DRIVER", "NODE_ENV"] as const;
/** Settings shown only as set or not set. */
const SECRETS = ["AUTH_SECRET", "DATABASE_URL", "ANTHROPIC_API_KEY", "VOYAGE_API_KEY", "RESEND_API_KEY", "INSURANCE_CARD_KEY_1", "AI_TEXT_KEY_1", "CRON_SECRET", "MSG91_AUTH_KEY", "S3_SECRET_ACCESS_KEY"] as const;

export async function switchesAndSettings() {
  const [sw, languages, signOffs, external] = await Promise.all([
    allSwitches(),
    prisma.aiLanguageSwitch.findMany({ select: { language: true, enabled: true, evaluationId: true } }),
    prisma.clinicalSignOff.findMany({ orderBy: { signedOffAt: "desc" }, take: 10, select: { id: true, scope: true, signedOffAt: true, revokedAt: true } }),
    prisma.configurationOverride.findMany({ where: { key: "ai.knowledge.external_providers", status: "PUBLISHED" }, select: { organizationId: true, value: true } }),
  ]);
  const env = process.env;
  return {
    switches: SWITCH_KEYS.map((k) => ({ key: k, console: sw[k].enabled, env: k === "REAL_DATA" ? env.AI_REAL_DATA_ENABLED === "true" : k === "PHI_ANTHROPIC" ? env.AI_PHI_ALLOWED_ANTHROPIC === "true" : k === "PHI_VOYAGE" ? env.AI_PHI_ALLOWED_VOYAGE === "true" : null })),
    languages, signOffs, externalKnowledge: external,
    settings: SHOWN.map((k) => ({ key: k, value: env[k] ?? null })),
    secrets: SECRETS.map((k) => ({ key: k, set: !!env[k] })),
  };
}

export async function aiView() {
  const since = startOfMonth();
  const [byOrg, byMode, failures] = await Promise.all([
    prisma.aiInteraction.groupBy({ by: ["organizationId", "facilityId"], where: { createdAt: { gte: since } }, _sum: { estimatedCostMicroUsd: true, inputTokens: true, outputTokens: true }, _count: true }),
    prisma.aiInteraction.groupBy({ by: ["mode", "model", "provider"], where: { createdAt: { gte: since } }, _sum: { estimatedCostMicroUsd: true }, _count: true }),
    prisma.knowledgeDocumentVersion.findMany({ where: { ingestionStatus: "FAILED" }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, createdAt: true, ingestionAttempts: true, document: { select: { organizationId: true } } } }),
  ]);
  const runsFile = path.join(process.cwd(), "eval", "rag", "sealed", "runs.json");
  const evaluations = existsSync(runsFile) ? (JSON.parse(readFileSync(runsFile, "utf8")) as Record<string, unknown>[]) : [];
  return {
    byFacility: byOrg.map((r) => ({ organizationId: r.organizationId, facilityId: r.facilityId, requests: r._count, costUsd: usd(r._sum.estimatedCostMicroUsd), tokens: (r._sum.inputTokens ?? 0) + (r._sum.outputTokens ?? 0) })),
    byMode: byMode.map((r) => ({ mode: r.mode, model: r.model, provider: r.provider, requests: r._count, costUsd: usd(r._sum.estimatedCostMicroUsd) })),
    evaluations, knowledgeFailures: failures.map((f) => ({ versionId: f.id, organizationId: f.document.organizationId, attempts: f.ingestionAttempts, at: f.createdAt })),
  };
}

export async function health() {
  const [byStatus, lanes, oldest, dead] = await Promise.all([
    prisma.domainEventOutbox.groupBy({ by: ["status"], _count: true }),
    prisma.domainEventOutbox.groupBy({ by: ["bulk"], where: { status: { in: ["PENDING", "RETRY"] } }, _count: true, _min: { createdAt: true } }),
    prisma.domainEventOutbox.findFirst({ where: { status: { in: ["PENDING", "RETRY"] } }, orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
    prisma.domainEventOutbox.findMany({ where: { status: "DEAD_LETTER" }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, eventType: true, attemptCount: true, lastErrorCode: true, createdAt: true } }),
  ]);
  const size = await prisma.$queryRaw<{ bytes: bigint }[]>(Prisma.sql`SELECT pg_database_size(current_database()) AS bytes`);
  const perfFile = path.join(process.cwd(), ".perf-report", "latest.md");
  return {
    outbox: Object.fromEntries(byStatus.map((s) => [s.status, s._count])),
    lanes: lanes.map((l) => ({ lane: l.bulk ? "bulk" : "live", waiting: l._count, oldest: l._min.createdAt })),
    oldestWaitingSeconds: oldest ? Math.round((Date.now() - oldest.createdAt.getTime()) / 1000) : 0,
    deadLettered: dead, databaseBytes: Number(size[0]?.bytes ?? 0),
    perfBudgets: existsSync(perfFile) ? readFileSync(perfFile, "utf8").split("\n").filter((l) => /within budget|PASS|FAIL/.test(l)).slice(0, 30) : [],
  };
}

export async function security(q: { action?: string; actor?: string } = {}) {
  const [log, sessions, failed, failedSignIns] = await Promise.all([
    prisma.platformAuditLog.findMany({ where: { ...(q.action ? { action: { contains: q.action } } : {}), ...(q.actor ? { actorUserId: q.actor } : {}) }, orderBy: { at: "desc" }, take: 200 }),
    prisma.userSession.findMany({ where: { revokedAt: null, expiresAt: { gt: new Date() }, user: { platformMember: { isNot: null } } }, select: { id: true, device: true, createdAt: true, lastSeenAt: true, user: { select: { email: true } } } }),
    prisma.auditEvent.groupBy({ by: ["type"], where: { type: { in: ["security.mfa.failed", "platform.console.signInFailed", "platform.console.locked"] }, createdAt: { gte: new Date(Date.now() - 7 * day) } }, _count: true }),
    // Decision 2b (Phase 8b): failed password sign-ins on every surface, and the alerts.
    failedSignInSummary(),
  ]);
  const checklist = path.join(process.cwd(), "docs", "SECURITY_CHECKLIST.md");
  const asvs = existsSync(checklist) ? readFileSync(checklist, "utf8").match(/\| Pass \| (\d+) \|\n\| Fail \| (\d+) \|\n\| N\/A \| (\d+) \|/) : null;
  return {
    audit: log, consoleSessions: sessions.map((s) => ({ id: s.id, device: s.device, email: s.user.email, signedInAt: s.createdAt, lastActiveAt: s.lastSeenAt })),
    failedSignIns,
    failures7d: Object.fromEntries(failed.map((f) => [f.type, f._count])),
    asvs: asvs ? { pass: Number(asvs[1]), fail: Number(asvs[2]), na: Number(asvs[3]) } : null,
  };
}

export async function compliance() {
  const doc = path.join(process.cwd(), "docs", "PRE_LAUNCH_CHECKLIST.md");
  const rows = existsSync(doc) ? readFileSync(doc, "utf8").split("\n").filter((l) => /^\| \d+ \| \*\*/.test(l)).map((l) => {
    const c = l.split("|").map((x) => x.trim());
    return { n: Number(c[1]), item: c[2].replace(/\*\*/g, ""), owner: c[4] ?? "", status: c[5] ?? "" };
  }) : [];
  const [requests, closing, consents] = await Promise.all([
    prisma.privacyRequest.groupBy({ by: ["requestType", "status"], _count: true }).catch(() => []),
    prisma.person.count({ where: { status: "CLOSED", purgedAt: null } }),
    prisma.personConsent.groupBy({ by: ["purpose", "decision"], _count: true }).catch(() => []),
  ]);
  return { preLaunch: rows, dataSubjectRequests: requests, closuresPending: closing, consents };
}

export async function integrations() {
  const [interop, gateways] = await Promise.all([
    prisma.interopConnection.groupBy({ by: ["system", "environment", "enabled"], _count: true }),
    prisma.facilityPaymentGateway.groupBy({ by: ["mode", "enabled"], _count: true }),
  ]);
  const env = process.env;
  return {
    interop, payments: gateways, note: "Payments go to each hospital's own account; the console never moves money.",
    providers: [
      { name: "Storage", set: !!(env.STORAGE_DRIVER || env.S3_BUCKET) }, { name: "Email (Resend)", set: !!env.RESEND_API_KEY },
      { name: "SMS", set: !!(env.MSG91_AUTH_KEY || env.SMS_PROVIDER) }, { name: "ABDM", set: false, note: "mock" }, { name: "NHCX", set: false, note: "mock" },
    ],
  };
}

export async function incidents() {
  return prisma.platformIncident.findMany({ orderBy: { declaredAt: "desc" }, take: 50, include: { entries: { orderBy: { at: "asc" } } } });
}

export async function pendingActions() {
  return prisma.platformPendingAction.findMany({ where: { status: "PENDING" }, orderBy: { requestedAt: "asc" }, select: { id: true, kind: true, params: true, reason: true, requestedByUserId: true, requestedAt: true, executeAfter: true } });
}
