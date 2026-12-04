import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { sqlAlias } from "@/lib/sqlSafe";
import type { Bucket, MetricRow } from "./definitions";

/**
 * Command centre §18.1–18.2 (docs/PLATFORM_CONSOLE_DESIGN.md): hospital operations and the patient platform, as
 * daily rollups. Read only by the rollup job (server-side, counts and sums): no row, key or dimension holds a person,
 * patient, user or account id; dimensions are categories, bands, or organisation and facility ids. Every metric is
 * recomputed for its whole day (re-runs and backfills change nothing).
 *
 * Durations: value = intervals counted, sum = total minutes, with a `band` dimension (§18 note on bands).
 * Billing is read, never written (counts and totals: §5.11, the console never moves money).
 * A metric returning null is a present-state snapshot that can't be rebuilt for a past day: the rollup keeps what it
 * stored on that day and only recomputes it today.
 */
const n = (v: unknown) => Number(v ?? 0);
const rows = async <T>(q: Prisma.Sql) => prisma.$queryRaw<T[]>(q);
export const BANDS = ["<15m", "15-30m", "30-60m", "1-2h", "2-4h", "4-12h", ">12h"] as const;
export const BAND_UPPER_MIN: Record<string, number> = { "<15m": 15, "15-30m": 30, "30-60m": 60, "1-2h": 120, "2-4h": 240, "4-12h": 720, ">12h": 1440 };
const BAND = (m: Prisma.Sql) => Prisma.sql`CASE WHEN ${m} < 15 THEN '<15m' WHEN ${m} < 30 THEN '15-30m' WHEN ${m} < 60 THEN '30-60m' WHEN ${m} < 120 THEN '1-2h' WHEN ${m} < 240 THEN '2-4h' WHEN ${m} < 720 THEN '4-12h' ELSE '>12h' END`;
const MIN = (a: Prisma.Sql, b: Prisma.Sql) => Prisma.sql`GREATEST(0, EXTRACT(EPOCH FROM (${b} - ${a})) / 60.0)`;

type OrgFac = { org: string; fac: string };
const counts = async (q: Prisma.Sql, extra: (r: OrgFac & Record<string, unknown>) => Record<string, string> = () => ({})) =>
  (await rows<OrgFac & { c: bigint; s?: unknown } & Record<string, unknown>>(q)).map((r) => ({ dims: { organizationId: r.org, facilityId: r.fac, ...extra(r) }, value: n(r.c), ...(r.s !== undefined ? { sum: Math.round(n(r.s)) } : {}) }));
/** Durations: (org, fac, band[, extra dims]) → count and total minutes. */
const DURATION_DIMS = ["kind", "status"] as const;
const durations = (inner: Prisma.Sql, extraCols: (typeof DURATION_DIMS)[number][] = []) => {
  // Security wave 1: extra dimension columns only from this allow-list (src/lib/sqlSafe.ts), never a built string.
  const extra = extraCols.length ? Prisma.sql`, ${Prisma.join(extraCols.map((c) => sqlAlias(c, DURATION_DIMS)), ", ")}` : Prisma.empty;
  return counts(Prisma.sql`SELECT org, fac, ${BAND(Prisma.raw("m"))} band${extra}, count(*) c, sum(m) s FROM (${inner}) x GROUP BY org, fac, band${extra}`,
    (r) => ({ band: String(r.band), ...Object.fromEntries(extraCols.map((k) => [k, String(r[k])])) }));
};
const isToday = (b: Bucket) => Date.now() >= b.start.getTime() && Date.now() < b.end.getTime();

export const DAILY_CC: Record<string, (b: Bucket) => Promise<MetricRow[] | null>> = {
  // ── §18.1 hospital operations ──
  "ops.opd.visits": (b) => counts(Prisma.sql`SELECT f."organizationId" org, e."facilityId" fac, count(*) c FROM "Encounter" e JOIN "Facility" f ON f.id = e."facilityId" WHERE e.type::text = 'OPD' AND e."registeredAt" >= ${b.start} AND e."registeredAt" < ${b.end} GROUP BY 1, 2`),
  "ops.opd.wait": (b) => durations(Prisma.sql`SELECT f."organizationId" org, q."facilityId" fac, ${MIN(Prisma.sql`q."enteredAt"`, Prisma.sql`q."startedAt"`)} m FROM "QueueEntry" q JOIN "Facility" f ON f.id = q."facilityId" WHERE q."queueType" = 'OPD_DOCTOR' AND q."startedAt" >= ${b.start} AND q."startedAt" < ${b.end}`),
  "ops.ed.arrivals": (b) => counts(Prisma.sql`SELECT f."organizationId" org, e."facilityId" fac, count(*) c FROM "Encounter" e JOIN "Facility" f ON f.id = e."facilityId" WHERE e.type::text = 'ED' AND e."registeredAt" >= ${b.start} AND e."registeredAt" < ${b.end} GROUP BY 1, 2`),
  "ops.ed.toTriage": (b) => durations(Prisma.sql`SELECT f."organizationId" org, e."facilityId" fac, ${MIN(Prisma.sql`e."registeredAt"`, Prisma.sql`t.first`)} m FROM "Encounter" e JOIN "Facility" f ON f.id = e."facilityId"
      JOIN (SELECT "encounterId", min("createdAt") first FROM "TriageAssessment" GROUP BY 1) t ON t."encounterId" = e.id
      WHERE e.type::text = 'ED' AND t.first >= ${b.start} AND t.first < ${b.end}`),
  "ops.ed.toDoctor": (b) => durations(Prisma.sql`SELECT f."organizationId" org, e."facilityId" fac, ${MIN(Prisma.sql`e."registeredAt"`, Prisma.sql`q.first`)} m FROM "Encounter" e JOIN "Facility" f ON f.id = e."facilityId"
      JOIN (SELECT "encounterId", min("startedAt") first FROM "QueueEntry" WHERE "queueType" = 'ED' AND "startedAt" IS NOT NULL AND "encounterId" IS NOT NULL GROUP BY 1) q ON q."encounterId" = e.id
      WHERE q.first >= ${b.start} AND q.first < ${b.end}`),
  "ops.admissions": (b) => counts(Prisma.sql`SELECT f."organizationId" org, e."facilityId" fac, count(*) c FROM "Admission" a JOIN "Encounter" e ON e.id = a."encounterId" JOIN "Facility" f ON f.id = e."facilityId" WHERE a."admittedAt" >= ${b.start} AND a."admittedAt" < ${b.end} GROUP BY 1, 2`),
  // value: discharges; sum: length of stay in hours.
  "ops.discharges": (b) => counts(Prisma.sql`SELECT f."organizationId" org, e."facilityId" fac, count(*) c, sum(GREATEST(0, EXTRACT(EPOCH FROM (d."dischargedAt" - a."admittedAt")) / 3600.0)) s
      FROM "Discharge" d JOIN "Admission" a ON a.id = d."admissionId" JOIN "Encounter" e ON e.id = a."encounterId" JOIN "Facility" f ON f.id = e."facilityId"
      WHERE d."dischargedAt" >= ${b.start} AND d."dischargedAt" < ${b.end} GROUP BY 1, 2`),
  // A present-state snapshot (beds by status now): only today's is computed; past days keep theirs.
  "ops.beds": async (b) => (isToday(b) ? counts(Prisma.sql`SELECT f."organizationId" org, bd."facilityId" fac, bd.status::text st, count(*) c FROM "Bed" bd JOIN "Facility" f ON f.id = bd."facilityId" GROUP BY 1, 2, 3`, (r) => ({ status: String(r.st) })) : null),
  // value: schedules; sum: scheduled minutes; plus one "available" row per facility: theatres, and 600 staffed minutes each.
  "ops.ot": async (b) => [
    ...(await counts(Prisma.sql`SELECT f."organizationId" org, s."facilityId" fac, s.status::text st, count(*) c, sum(GREATEST(0, EXTRACT(EPOCH FROM (s."endAt" - s."startAt")) / 60.0)) s
      FROM "SurgerySchedule" s JOIN "Facility" f ON f.id = s."facilityId" WHERE s."startAt" >= ${b.start} AND s."startAt" < ${b.end} GROUP BY 1, 2, 3`, (r) => ({ status: String(r.st) }))),
    ...(await counts(Prisma.sql`SELECT f."organizationId" org, t."facilityId" fac, count(*) c, count(*) * 600 s FROM "OperatingTheatre" t JOIN "Facility" f ON f.id = t."facilityId" WHERE t.active AND t."createdAt" < ${b.end} GROUP BY 1, 2`, () => ({ status: "available" }))),
  ],
  "ops.lab.tat": (b) => durations(Prisma.sql`SELECT f."organizationId" org, e."facilityId" fac, ${MIN(Prisma.sql`o."orderedAt"`, Prisma.sql`r."resultedAt"`)} m FROM "LabResult" r JOIN "LabOrder" o ON o.id = r."labOrderId" JOIN "Encounter" e ON e.id = o."encounterId" JOIN "Facility" f ON f.id = e."facilityId"
      WHERE r.version = 1 AND r."resultedAt" >= ${b.start} AND r."resultedAt" < ${b.end}`),
  "ops.rad.tat": (b) => durations(Prisma.sql`SELECT f."organizationId" org, e."facilityId" fac, ${MIN(Prisma.sql`o."orderedAt"`, Prisma.sql`r."reportedAt"`)} m FROM "ImagingReport" r JOIN "ImagingOrder" o ON o.id = r."imagingOrderId" JOIN "Encounter" e ON e.id = o."encounterId" JOIN "Facility" f ON f.id = e."facilityId"
      WHERE r.version = 1 AND r."reportedAt" >= ${b.start} AND r."reportedAt" < ${b.end}`),
  // Critical results reported that day: kind (lab, imaging), acknowledged or open, and minutes to acknowledgement.
  "ops.critical.ack": async (b) => {
    const q = (kind: string, t: Prisma.Sql) => Prisma.sql`SELECT org, fac, ${kind}::text kind, CASE WHEN ack IS NULL THEN 'open' ELSE 'acknowledged' END status, CASE WHEN ack IS NULL THEN 'open' ELSE ${BAND(Prisma.raw("m"))} END band, count(*) c, sum(m) s
      FROM (${t}) x GROUP BY 1, 2, 3, 4, 5`;
    const lab = Prisma.sql`SELECT f."organizationId" org, e."facilityId" fac, r."acknowledgedAt" ack, CASE WHEN r."acknowledgedAt" IS NULL THEN 0 ELSE ${MIN(Prisma.sql`r."resultedAt"`, Prisma.sql`r."acknowledgedAt"`)} END m
      FROM "LabResult" r JOIN "LabOrder" o ON o.id = r."labOrderId" JOIN "Encounter" e ON e.id = o."encounterId" JOIN "Facility" f ON f.id = e."facilityId" WHERE r."isCritical" AND r.version = 1 AND r."resultedAt" >= ${b.start} AND r."resultedAt" < ${b.end}`;
    const img = Prisma.sql`SELECT f."organizationId" org, e."facilityId" fac, r."acknowledgedAt" ack, CASE WHEN r."acknowledgedAt" IS NULL THEN 0 ELSE ${MIN(Prisma.sql`r."reportedAt"`, Prisma.sql`r."acknowledgedAt"`)} END m
      FROM "ImagingReport" r JOIN "ImagingOrder" o ON o.id = r."imagingOrderId" JOIN "Encounter" e ON e.id = o."encounterId" JOIN "Facility" f ON f.id = e."facilityId" WHERE r."isCritical" AND r.version = 1 AND r."reportedAt" >= ${b.start} AND r."reportedAt" < ${b.end}`;
    const dims = (r: Record<string, unknown>) => ({ kind: String(r.kind), status: String(r.status), band: String(r.band) });
    return [...(await counts(q("lab", lab), dims)), ...(await counts(q("imaging", img), dims))];
  },
  "ops.pharmacy.dispensed": (b) => counts(Prisma.sql`SELECT f."organizationId" org, e."facilityId" fac, d.status::text st, count(*) c FROM "DispensingRecord" d JOIN "MedicationOrder" mo ON mo.id = d."medicationOrderId" JOIN "Encounter" e ON e.id = mo."encounterId" JOIN "Facility" f ON f.id = e."facilityId"
      WHERE d."createdAt" >= ${b.start} AND d."createdAt" < ${b.end} GROUP BY 1, 2, 3`, (r) => ({ status: String(r.st) })),
  "ops.medRound": (b) => counts(Prisma.sql`SELECT f."organizationId" org, e."facilityId" fac, a.status::text st, count(*) c FROM "MedicationAdministration" a JOIN "MedicationOrder" mo ON mo.id = a."medicationOrderId" JOIN "Encounter" e ON e.id = mo."encounterId" JOIN "Facility" f ON f.id = e."facilityId"
      WHERE a."scheduledAt" >= ${b.start} AND a."scheduledAt" < ${b.end} GROUP BY 1, 2, 3`, (r) => ({ status: String(r.st) })),
  "ops.billing.raised": (b) => counts(Prisma.sql`SELECT f."organizationId" org, i."facilityId" fac, count(*) c, sum(i."totalMinor") s FROM "Invoice" i JOIN "Facility" f ON f.id = i."facilityId" WHERE i."issuedAt" >= ${b.start} AND i."issuedAt" < ${b.end} AND i."voidedAt" IS NULL GROUP BY 1, 2`),
  "ops.billing.collected": (b) => counts(Prisma.sql`SELECT f."organizationId" org, p."facilityId" fac, count(*) c, sum(p."amountMinor" - p."refundedMinor") s FROM public."Payment" p JOIN "Facility" f ON f.id = p."facilityId" WHERE p."receivedAt" >= ${b.start} AND p."receivedAt" < ${b.end} AND p."voidedAt" IS NULL GROUP BY 1, 2`),
  // value: pre-authorisations decided; sum: minutes from request to decision.
  "ops.preauth": (b) => counts(Prisma.sql`SELECT f."organizationId" org, e."facilityId" fac, pa.status::text st, count(*) c, sum(${MIN(Prisma.sql`pa."requestedAt"`, Prisma.sql`pa."decidedAt"`)}) s
      FROM "PreAuthorization" pa JOIN "Encounter" e ON e.id = pa."encounterId" JOIN "Facility" f ON f.id = e."facilityId" WHERE pa."decidedAt" >= ${b.start} AND pa."decidedAt" < ${b.end} GROUP BY 1, 2, 3`, (r) => ({ status: String(r.st) })),
  "ops.noShow": (b) => counts(Prisma.sql`SELECT f."organizationId" org, a."facilityId" fac, a.status::text st, count(*) c FROM "Appointment" a JOIN "Facility" f ON f.id = a."facilityId" WHERE a."scheduledStart" >= ${b.start} AND a."scheduledStart" < ${b.end} GROUP BY 1, 2, 3`, (r) => ({ status: String(r.st) })),

  // ── §18.2 the patient platform ──
  "patients.signupSource": async (b) => (await rows<{ src: string; l: string | null; c: bigint }>(Prisma.sql`SELECT CASE WHEN p."createdAt" < a."createdAt" - interval '1 day' THEN 'hospital' ELSE 'self' END src, p."preferredLanguage" l, count(*) c
      FROM "PersonAccount" a JOIN "Person" p ON p.id = a."personId" WHERE a."createdAt" >= ${b.start} AND a."createdAt" < ${b.end} GROUP BY 1, 2`)).map((r) => ({ dims: { source: r.src, language: r.l ?? "unknown" }, value: n(r.c) })),
  "patients.links": async (b) => (await rows<{ st: string; c: bigint }>(Prisma.sql`SELECT status::text st, count(*) c FROM "PersonPatientLink" WHERE "createdAt" >= ${b.start} AND "createdAt" < ${b.end} GROUP BY 1`)).map((r) => ({ dims: { status: r.st }, value: n(r.c) })),
  "shares.created": async (b) => (await rows<{ k: string; cat: string; c: bigint }>(Prisma.sql`SELECT kind::text k, unnest(CASE WHEN cardinality(categories) = 0 THEN ARRAY['none'] ELSE categories::text[] END) cat, count(*) c FROM "RecordShare" WHERE "createdAt" >= ${b.start} AND "createdAt" < ${b.end} GROUP BY 1, 2`))
    .map((r) => ({ dims: { kind: r.k, category: r.cat }, value: n(r.c) })),
  "shares.ended": async (b) => (await rows<{ k: string; st: string; c: bigint }>(Prisma.sql`SELECT kind::text k, status::text st, count(*) c FROM "RecordShare" WHERE "endedAt" >= ${b.start} AND "endedAt" < ${b.end} GROUP BY 1, 2`)).map((r) => ({ dims: { kind: r.k, status: r.st }, value: n(r.c) })),
  "consents.decided": async (b) => (await rows<{ st: string; cat: string; c: bigint }>(Prisma.sql`SELECT status::text st, unnest(CASE WHEN cardinality(scopes) = 0 THEN ARRAY['none'] ELSE scopes END) cat, count(*) c FROM "PersonConsent" WHERE "decidedAt" >= ${b.start} AND "decidedAt" < ${b.end} GROUP BY 1, 2`))
    .map((r) => ({ dims: { status: r.st, category: r.cat }, value: n(r.c) })),
  // Proxy grants as of the end of the day: active (granted, not yet revoked then) or revoked.
  "proxies.byStatus": async (b) => (await rows<{ st: string; c: bigint }>(Prisma.sql`SELECT CASE WHEN "revokedAt" IS NULL OR "revokedAt" >= ${b.end} THEN 'ACTIVE' ELSE 'REVOKED' END st, count(*) c FROM "ProxyGrant" WHERE "createdAt" < ${b.end} GROUP BY 1`))
    .map((r) => ({ dims: { status: r.st }, value: n(r.c) })),
  "scanShare.checkins": (b) => counts(Prisma.sql`SELECT f."organizationId" org, s."facilityId" fac, s.status::text st, count(*) c FROM "ScanShareCheckIn" s JOIN "Facility" f ON f.id = s."facilityId" WHERE s."createdAt" >= ${b.start} AND s."createdAt" < ${b.end} GROUP BY 1, 2, 3`, (r) => ({ status: String(r.st) })),
  // Data-subject requests waiting at the end of the day, by kind and age against the 30-day deadline (closures today).
  "dsr.requests": async (b) => (await rows<{ band: string; c: bigint }>(Prisma.sql`SELECT CASE WHEN ${b.end} - "closedAt" < interval '7 days' THEN '<7d' WHEN ${b.end} - "closedAt" < interval '21 days' THEN '7-21d' WHEN ${b.end} - "closedAt" <= interval '30 days' THEN '21-30d' ELSE '>30d' END band, count(*) c
      FROM "Person" WHERE "closedAt" IS NOT NULL AND "closedAt" < ${b.end} AND ("purgedAt" IS NULL OR "purgedAt" >= ${b.end}) GROUP BY 1`)).map((r) => ({ dims: { kind: "closure", ageBand: r.band }, value: n(r.c) })),
};

export const DAILY_CC_SYSTEM: Record<string, (b: Bucket) => Promise<MetricRow[] | null>> = {
  // ── §18.3 the workflow spine: events by type and status (recorded that day), deliveries by consumer and status ──
  "spine.events": async (b) => (await rows<{ t: string; st: string; c: bigint }>(Prisma.sql`SELECT "eventType" t, status::text st, count(*) c FROM "DomainEventOutbox" WHERE "recordedAt" >= ${b.start} AND "recordedAt" < ${b.end} GROUP BY 1, 2`))
    .map((r) => ({ dims: { eventType: r.t, status: r.st }, value: n(r.c) })),
  "spine.deliveries": async (b) => (await rows<{ k: string; st: string; c: bigint }>(Prisma.sql`SELECT "consumerName" k, status::text st, count(*) c FROM "DomainEventDelivery" WHERE "updatedAt" >= ${b.start} AND "updatedAt" < ${b.end} GROUP BY 1, 2`))
    .map((r) => ({ dims: { consumer: r.k, status: r.st }, value: n(r.c) })),
  // ── §18.4 system: table sizes (snapshot, today only; the top 60) and storage objects by bucket ──
  "storage.objects": async (b) => {
    const out: MetricRow[] = [];
    const [docs] = await rows<{ c: bigint }>(Prisma.sql`SELECT count(*) c FROM "PersonDocument" WHERE "uploadedAt" < ${b.end}`);
    out.push({ dims: { bucket: "patient-uploads" }, value: n(docs.c) });
    const [k] = await rows<{ c: bigint; s: bigint | null }>(Prisma.sql`SELECT count(*) c, sum("byteSize") s FROM "KnowledgeDocumentVersion" WHERE "createdAt" < ${b.end}`);
    out.push({ dims: { bucket: "knowledge" }, value: n(k.c), sum: n(k.s) });
    return out;
  },
};

export const DAILY_CC_SECURITY: Record<string, (b: Bucket) => Promise<MetricRow[] | null>> = {
  // ── §18.5 security posture (accounts by role: counts only) ──
  "security.mfaCoverage": async (b) => (await rows<{ role: string; on: boolean; c: bigint }>(Prisma.sql`SELECT role::text role, ("mfaEnabledAt" IS NOT NULL AND "mfaEnabledAt" < ${b.end}) "on", count(*) c FROM "User" WHERE "createdAt" < ${b.end} AND role::text <> 'PATIENT' GROUP BY 1, 2`))
    .map((r) => ({ dims: { role: r.role, status: r.on ? "on" : "off" }, value: n(r.c) })),
  "security.sessions": async (b) => (await rows<{ role: string; c: bigint }>(Prisma.sql`SELECT u.role::text role, count(*) c FROM "UserSession" s JOIN "User" u ON u.id = s."userId" WHERE s."createdAt" < ${b.end} AND s."expiresAt" > ${b.end} AND (s."revokedAt" IS NULL OR s."revokedAt" > ${b.end}) AND s."lastSeenAt" > ${b.end} - interval '12 hours' GROUP BY 1`))
    .map((r) => ({ dims: { role: r.role }, value: n(r.c) })),
  "security.accessRequests": async (b) => (await rows<{ st: string; c: bigint }>(Prisma.sql`SELECT status::text st, count(*) c FROM "AccessRequest" WHERE "createdAt" >= ${b.start} AND "createdAt" < ${b.end} GROUP BY 1`)).map((r) => ({ dims: { status: r.st }, value: n(r.c) })),
  "security.breakGlass": async (b) => (await rows<{ st: string; c: bigint }>(Prisma.sql`SELECT status::text st, count(*) c FROM "BreakGlassAccess" WHERE "activatedAt" >= ${b.start} AND "activatedAt" < ${b.end} GROUP BY 1`)).map((r) => ({ dims: { status: r.st }, value: n(r.c) })),
  // Authenticators by encryption key version (the version in use and how many rows still need the rekey).
  "security.mfaKeyVersions": async (b) => (await rows<{ v: number | null; c: bigint; first: Date | null }>(Prisma.sql`SELECT "mfaTotpKeyVersion" v, count(*) c, min("mfaEnabledAt") first FROM "User" WHERE "mfaEnabledAt" IS NOT NULL AND "mfaEnabledAt" < ${b.end} GROUP BY 1`))
    .map((r) => ({ dims: { kind: r.v === null ? "legacy (AUTH_SECRET)" : `v${r.v}` }, value: n(r.c), sum: r.first ? Math.floor(r.first.getTime() / 1000) : 0 })),
  // ── §18.6 knowledge pipeline health: document versions by ingestion status, per organisation ──
  "knowledge.ingest": async (b) => (await rows<{ org: string; st: string; c: bigint }>(Prisma.sql`SELECT d."organizationId" org, v."ingestionStatus"::text st, count(*) c FROM "KnowledgeDocumentVersion" v JOIN "KnowledgeDocument" d ON d.id = v."documentId" WHERE v."createdAt" < ${b.end} GROUP BY 1, 2`))
    .map((r) => ({ dims: { organizationId: r.org, status: r.st }, value: n(r.c) })),
};

export const HOURLY_CC: Record<string, (b: Bucket, isCurrent: boolean) => Promise<MetricRow[]>> = {
  // Table sizes (the top 60): a snapshot of the current hour only, like db.bytes (a past hour's size can't be rebuilt,
  // and the rollup's own writes move it, so it isn't a daily metric).
  "db.tableBytes": async (_b, cur) => (cur ? (await rows<{ t: string; bytes: bigint }>(Prisma.sql`SELECT relname t, pg_total_relation_size(relid) bytes FROM pg_stat_user_tables ORDER BY 2 DESC LIMIT 60`))
    .map((r) => ({ dims: { table: r.t }, value: n(r.bytes) })) : []),
  // Deliveries processed per consumer in the hour (throughput) and their failures.
  "spine.throughput": async (b) => (await rows<{ k: string; st: string; c: bigint }>(Prisma.sql`SELECT "consumerName" k, status::text st, count(*) c FROM "DomainEventDelivery" WHERE "updatedAt" >= ${b.start} AND "updatedAt" < ${b.end} GROUP BY 1, 2`))
    .map((r) => ({ dims: { consumer: r.k, status: r.st }, value: n(r.c) })),
};

/** Metrics whose period total is the last day's value (point-in-time), like §10's SNAPSHOT set. */
export const SNAPSHOT_CC = ["ops.beds", "proxies.byStatus", "dsr.requests", "storage.objects", "security.mfaCoverage", "security.sessions", "security.mfaKeyVersions", "knowledge.ingest"];
