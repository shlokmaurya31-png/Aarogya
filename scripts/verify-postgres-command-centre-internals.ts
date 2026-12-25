/**
 * Command centre §18.3–18.5 (docs/PLATFORM_CONSOLE_DESIGN.md): the spine and system internals, with canaries.
 *
 *   I1  configuration: a canary secret is shown only as "set"; a safe setting shows its value
 *   I2  running and slow queries are fingerprints: a running query carrying canary literals shows none of them
 *   I3  the error explorer is scrubbed: an error carrying a name, phone, email and diagnosis stores none of them
 *   I4  every tick is a PlatformJobRun row with numbers only
 *   I5  the event explorer lists a dead letter with ids only (no payload, message or person); retry puts it back to
 *       RETRY, by support, with a reason, audited with its event; a viewer can't
 *   I6  rate-limit refusals are counted by key prefix only (no email or address)
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { configuration, queries } from "../src/lib/platform/internals";
import { flushErrorGroups } from "../src/lib/platform/errorGroups";
import { flushRateLimitHits } from "../src/lib/platform/rateLimitHits";
import { eventList, retryEvent } from "../src/lib/platform/spine";
import { logError } from "../src/lib/safeLog";
import { rateLimit } from "../src/lib/auth/rateLimit";
import { runTick } from "../src/lib/runner/tick";
import { registerAllConsumers } from "../src/lib/runner/consumers";
import { emitDomainEvent } from "../src/lib/events/emit";
import { consoleEvent, writeAuditRow } from "../src/lib/platform/audit";
import { hashPassword } from "../src/lib/auth/password";
import type { ConsoleActor } from "../src/lib/platform/access";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const CANARY = { name: "Zephyrine Quillwort", phone: "9876543210", email: `canary-${tag}@verify.aarogya`, diag: `CANARYDIAG${tag}`, secret: `CANARYSECRET${tag}` };
const has = (v: unknown, needles: string[]) => { const j = JSON.stringify(v); return needles.filter((n) => j.includes(n)); };

async function member(role: "PLATFORM_SUPPORT" | "PLATFORM_VIEWER"): Promise<ConsoleActor> {
  const u = await prisma.user.create({ data: { email: `int-${role}-${tag}@verify.aarogya`.toLowerCase(), passwordHash: await hashPassword("copper lantern river kettle"), role: "AAROGYA_ADMIN", displayName: `Internals ${role}` } });
  const m = await prisma.platformMember.create({ data: { userId: u.id, role } });
  return { userId: u.id, role, memberId: m.id, email: u.email, displayName: u.displayName };
}

async function main() {
  registerAllConsumers();
  process.env.ERROR_GROUPS = "on";

  // ── I1 ──
  const cfg = configuration({ CRON_SECRET: CANARY.secret, AUTH_SECRET: CANARY.secret, ANTHROPIC_API_KEY: CANARY.secret, MFA_ENCRYPTION_KEY_7: CANARY.secret, EMAIL_PROVIDER: "outbox", NODE_ENV: "production" });
  const cron = cfg.find((c) => c.name === "CRON_SECRET"), key7 = cfg.find((c) => c.name === "MFA_ENCRYPTION_KEY_7"), email = cfg.find((c) => c.name === "EMAIL_PROVIDER");
  report("I1: configuration shows a secret only as set (a canary value never appears, versioned keys included); a safe setting shows its value",
    has(cfg, [CANARY.secret]).length === 0 && cron?.set === true && cron.value === null && key7?.set === true && key7.value === null && email?.value === "outbox", `${cfg.length} settings`);

  // ── I2 ── a query with canary literals running on another connection.
  const slow = prisma.$queryRawUnsafe(`SELECT pg_sleep(1.5), '${CANARY.name}' AS n, '${CANARY.phone}' AS p, '${CANARY.email}' AS e, 9876543210 AS x`).catch(() => null);
  await new Promise((r) => setTimeout(r, 400));
  const q = await queries();
  await slow;
  const sleeping = q.running.find((r) => /pg_sleep/.test(r.fingerprint));
  report("I2: running (and slow) queries are fingerprints: a running query with canary literals shows none of them",
    !!sleeping && has(q, [CANARY.name, CANARY.phone, CANARY.email, "9876543210"]).length === 0 && /pg_sleep\(\?\)/.test(sleeping.fingerprint), sleeping?.fingerprint ?? "not seen running");

  // ── I3 ──
  for (let i = 0; i < 3; i++) logError("gate.internals", Object.assign(new Error(`Patient ${CANARY.name} (${CANARY.phone}, ${CANARY.email}) diagnosis "${CANARY.diag}" failed after ${1000 + i} ms`), { code: "P2025" }));
  await flushErrorGroups();
  const groups = await prisma.platformErrorGroup.findMany({ where: { route: "gate.internals" } });
  report("I3: the error explorer is scrubbed: grouped by place and class, the same shape counted together, no name, phone, email or diagnosis stored",
    groups.length === 1 && groups[0].count >= 3 && groups[0].errorClass === "Error:P2025" && has(groups, [CANARY.name, "Quillwort", CANARY.phone, CANARY.email, CANARY.diag]).length === 0, `${groups.length} group, count ${groups[0]?.count}`);

  // ── I4 ──
  const before = await prisma.platformJobRun.count();
  await runTick({ budgetMs: 20_000 });
  const run = await prisma.platformJobRun.findFirst({ orderBy: { startedAt: "desc" } });
  const numeric = !!run && Object.values(run.counts as Record<string, unknown>).every((v) => typeof v === "number");
  report("I4: every tick is a job run: duration, outcome, step counts (numbers only)", (await prisma.platformJobRun.count()) === before + 1 && run?.outcome === "OK" && numeric, `${run?.durationMs} ms, ${Object.keys((run?.counts ?? {}) as object).length} counts`);

  // ── I5 ── a dead letter (an event emitted, then failed by hand), listed and retried.
  const org = await prisma.organization.findFirstOrThrow({ select: { id: true } });
  // A real console action (its audit row and event together, as C10 requires), whose event is then dead-lettered.
  const auditId = await prisma.$transaction(async (tx) => { const id = await writeAuditRow(tx, { actor: null, action: `gate.${CANARY.diag}`, outcome: "DONE" }); await emitDomainEvent(tx, { ...consoleEvent(id, { actor: null, action: `gate.${CANARY.diag}`, outcome: "DONE" }), type: "PlatformActionRecorded" });
    await tx.domainEventOutbox.updateMany({ where: { aggregateId: id }, data: { status: "DEAD_LETTER" } }); return id; });
  const aggregateId = auditId;
  const ev = await prisma.domainEventOutbox.findFirstOrThrow({ where: { aggregateId }, select: { eventId: true } });
  await prisma.domainEventOutbox.update({ where: { eventId: ev.eventId }, data: { status: "DEAD_LETTER", lastErrorCode: "GATE", lastErrorMessage: `Failed for ${CANARY.name}` } });
  const listed = (await eventList({ status: "DEAD_LETTER", take: 100 })).find((e) => e.eventId === ev.eventId);
  const support = await member("PLATFORM_SUPPORT"), viewer = await member("PLATFORM_VIEWER");
  const viewerTry = await retryEvent(viewer, ev.eventId, "Gate: a viewer tries").then(() => "ok", (e) => (e as { code?: string }).code);
  const noReason = await retryEvent(support, ev.eventId, "").then(() => "ok", (e) => (e as { code?: string }).code);
  await retryEvent(support, ev.eventId, "Gate: consumer fixed");
  const after = await prisma.domainEventOutbox.findUniqueOrThrow({ where: { eventId: ev.eventId }, select: { status: true, attemptCount: true } });
  const audit = await prisma.platformAuditLog.findFirst({ where: { action: "spine.retry", targetId: ev.eventId } });
  const auditEvent = audit ? await prisma.domainEventOutbox.count({ where: { eventType: "PlatformActionRecorded", aggregateId: audit.id } }) : 0;
  report("I5: the explorer lists a dead letter with ids only (no payload, message or person); support retries it with a reason (audited, with its event); a viewer can't",
    !!listed && listed.aggregateId === aggregateId && !("payload" in listed) && has(listed, [CANARY.name, CANARY.diag]).length === 0 && viewerTry === "ROLE" && noReason === "REASON" && after.status === "RETRY" && after.attemptCount === 0 && !!audit && auditEvent === 1,
    `listed ${!!listed}, viewer ${viewerTry}, no reason ${noReason}, after ${after.status}, audit ${!!audit}, event ${auditEvent}; org ${org.id ? "ok" : ""}`);

  // ── I6 ──
  const key = `gatelimit-${tag}:${CANARY.email}`;
  for (let i = 0; i < 4; i++) await rateLimit(key, 1, 60_000);
  await flushRateLimitHits();
  const hits = await prisma.rateLimitHit.findMany({ where: { prefix: { startsWith: "gatelimit" } } });
  report("I6: rate-limit refusals are counted by key prefix per hour, never the rest of the key", hits.length === 1 && hits[0].hits === 3 && has(await prisma.rateLimitHit.findMany(), [CANARY.email, "@"]).length === 0, `${hits[0]?.prefix} ${hits[0]?.hits}`);

  await prisma.platformMember.updateMany({ where: { userId: { in: [support.userId, viewer.userId] } }, data: { removedAt: new Date() } });
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
