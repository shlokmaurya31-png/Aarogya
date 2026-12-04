import { prisma } from "@/lib/db";
import { recordAuditEvent } from "@/lib/auth/audit";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/auth/rbac";
import { sendEmail } from "@/lib/email/send";
import { messageText } from "@/lib/notifications/texts";
import { personLanguage } from "./notifications";
import { drainObjectDeletions, queueObjectDeletions } from "@/lib/storage/deletionQueue";
import { emitDomainEvent } from "@/lib/events/emit";
import { endShareTx } from "@/lib/sharing/shares";
import { declinePendingRequestsTx } from "@/lib/sharing/requests";
import { emitFacilityEvent } from "@/lib/events/facilityEvent";
import { requireOwnedPerson } from "./access";
import { withdrawAllergyBridges } from "@/lib/documents/merge";

/**
 * Phase 0, part 2 — account closure (docs/PERSON_IDENTITY_DESIGN.md §15 Q6).
 *
 *   close    the person's own login, with an explicit confirmation. From that
 *            moment nothing person-level is visible to anyone (the resolver
 *            only serves ACTIVE Persons): no uploads to hospitals, no portal.
 *   reopen   the same login, within the grace period: everything as before.
 *   purge    after CLOSURE_GRACE_DAYS (30), the runner deletes the person's
 *            patient-provided data: their documents (rows and stored bytes),
 *            contacts, identifiers, choices and access log; their links end
 *            (UNLINKED, ACCOUNT_CLOSED) and the login ends. Facility records
 *            are never touched — encounters, results, notes, bills, facility
 *            documents — and neither is anything a clinician confirmed into
 *            them (an upload a facility record references stays, detached
 *            from the Person, under records retention). A legal hold on any
 *            linked record defers the purge until the hold is lifted.
 */

export const CLOSURE_GRACE_DAYS = 30;
const DAY = 86_400_000;

async function closedOwnedPerson(userId: string) {
  const acct = await prisma.personAccount.findUnique({ where: { userId }, select: { personId: true, endedAt: true, person: { select: { status: true, purgeAfter: true, purgedAt: true } } } });
  if (!acct || acct.endedAt || acct.person.status !== "CLOSED" || acct.person.purgedAt) return null;
  return { personId: acct.personId, purgeAfter: acct.person.purgeAfter! };
}

async function tell(personId: string, subject: string, text: string) {
  const a = await prisma.personAccount.findFirst({ where: { personId, role: "OWNER" }, orderBy: { createdAt: "desc" }, select: { user: { select: { email: true } } } });
  if (a?.user.email) await sendEmail({ to: a.user.email, subject, text }).catch(() => undefined);
}

export async function closePersonAccount(userId: string, confirm: string) {
  if (confirm !== "CLOSE") throw new BadRequestError('Confirm by sending confirm: "CLOSE".');
  const personId = await requireOwnedPerson(userId);
  const now = new Date();
  const purgeAfter = new Date(now.getTime() + CLOSURE_GRACE_DAYS * DAY);
  await prisma.$transaction(async (tx) => {
    const r = await tx.person.updateMany({ where: { id: personId, status: "ACTIVE" }, data: { status: "CLOSED", closedAt: now, purgeAfter, version: { increment: 1 } } });
    if (r.count !== 1) throw new ConflictError("This account changed concurrently. Refresh and try again.");
    await tx.personAccessLogEntry.create({ data: { personId, kind: "ACCOUNT_CLOSED", actorUserId: userId, detail: { purgeAfter: purgeAfter.toISOString() } } });
    // Week 4c: closing ends every share the person gave and declines what is waiting; reopening doesn't bring them back.
    for (const s of await tx.recordShare.findMany({ where: { personId, status: { in: ["PENDING", "ACTIVE"] } }, select: { id: true } })) await endShareTx(tx, s.id, "REVOKED", "PERSON_CLOSED", userId);
    await declinePendingRequestsTx(tx, personId, userId);
    await emitDomainEvent(tx, { type: "PersonAccountClosed", aggregateId: personId, personId, actorUserId: userId, payload: { personId, purgeAfter: purgeAfter.toISOString() } });
  });
  await recordAuditEvent("person.account.closed", userId, { personId, purgeAfter: purgeAfter.toISOString() });
  // Flagship 2e: in the person's language; "in 30 days" rather than a date (these texts carry no dates).
  const lang = await personLanguage(personId);
  await tell(personId, messageText("account.CLOSED.subject", lang).text, messageText("account.CLOSED.body", lang, { days: CLOSURE_GRACE_DAYS }).text);
  return { status: "CLOSED" as const, purgeAfter: purgeAfter.toISOString() };
}

export async function reopenPersonAccount(userId: string) {
  const closed = await closedOwnedPerson(userId);
  if (!closed) throw new NotFoundError();
  if (closed.purgeAfter.getTime() <= Date.now()) throw new ConflictError("The grace period has ended; this account can't be reopened.");
  await prisma.$transaction(async (tx) => {
    const r = await tx.person.updateMany({ where: { id: closed.personId, status: "CLOSED", purgedAt: null }, data: { status: "ACTIVE", closedAt: null, purgeAfter: null, version: { increment: 1 } } });
    if (r.count !== 1) throw new ConflictError("This account changed concurrently. Refresh and try again.");
    await tx.personAccessLogEntry.create({ data: { personId: closed.personId, kind: "ACCOUNT_REOPENED", actorUserId: userId } });
    await emitDomainEvent(tx, { type: "PersonAccountReopened", aggregateId: closed.personId, personId: closed.personId, actorUserId: userId, payload: { personId: closed.personId } });
  });
  await recordAuditEvent("person.account.reopened", userId, { personId: closed.personId });
  return { status: "ACTIVE" as const };
}

/** Is any record linked to this Person (in any link state) under a legal hold? */
async function underLegalHold(personId: string): Promise<boolean> {
  const patientIds = (await prisma.personPatientLink.findMany({ where: { personId }, select: { patientId: true } })).map((l) => l.patientId);
  if (!patientIds.length) return false;
  return (await prisma.privacyRequest.count({ where: { patientId: { in: patientIds }, legalHold: true } })) > 0;
}

/** Facility rows that reference an upload (it is then a facility record's, and stays). */
async function uploadReferenced(documentId: string): Promise<boolean> {
  const n = await Promise.all([
    prisma.complianceEvidence.count({ where: { documentId } }),
    prisma.credential.count({ where: { documentId } }),
    prisma.staffPrivilege.count({ where: { documentId } }),
    prisma.claimSubmissionDocument.count({ where: { documentId } }),
    prisma.claimQuery.count({ where: { responseDocumentIds: { contains: documentId } } }),
  ]);
  return n.some((x) => x > 0);
}

/**
 * The runner's sweep: purge every CLOSED Person whose grace period has ended
 * (see the file comment). Each Person in its own transaction; idempotent.
 */
export async function purgeClosedPersons(opts: { now?: Date; batchSize?: number } = {}) {
  const now = opts.now ?? new Date();
  const due = await prisma.person.findMany({ where: { status: "CLOSED", purgedAt: null, purgeAfter: { lte: now } }, select: { id: true }, take: opts.batchSize ?? 50, orderBy: { purgeAfter: "asc" } });
  const out = { purged: 0, deferredForLegalHold: 0, documentsDeleted: 0, documentsKept: 0 };
  for (const { id: personId } of due) {
    if (await underLegalHold(personId)) {
      out.deferredForLegalHold += 1;
      await recordAuditEvent("person.account.purgeDeferred", null, { personId, reason: "LEGAL_HOLD" });
      continue;
    }
    const docs = await prisma.personDocument.findMany({ where: { personId }, select: { id: true, storageRef: true } });
    // The pipeline's derived objects (page copies, normalized images, PDF rasters) go with them.
    const pageObjects = (await prisma.documentPage.findMany({ where: { personId }, select: { storageRef: true, rasterRef: true } })).flatMap((p) => (p.rasterRef ? [p.storageRef, p.rasterRef] : [p.storageRef]));
    const legacy = await prisma.clinicalDocument.findMany({ where: { personId }, select: { id: true, storageRef: true } });
    const keepLegacy: string[] = [];
    for (const d of legacy) if (await uploadReferenced(d.id)) keepLegacy.push(d.id);
    const deleteLegacy = legacy.filter((d) => !keepLegacy.includes(d.id));
    const owner = await prisma.personAccount.findFirst({ where: { personId, role: "OWNER" }, orderBy: { createdAt: "desc" }, select: { userId: true } });
    const objectRefs = [...[...docs, ...deleteLegacy].map((d) => d.storageRef).filter((r): r is string => !!r), ...pageObjects];
    await prisma.$transaction(async (tx) => {
      const live = await tx.personPatientLink.findMany({ where: { personId, status: { in: ["ACTIVE", "PENDING_VERIFICATION", "REVERIFICATION_REQUIRED"] } } });
      for (const l of live) {
        await tx.personPatientLink.update({ where: { id: l.id }, data: { status: "UNLINKED", unlinkedAt: now, unlinkedBy: "PERSON", unlinkedReason: "ACCOUNT_CLOSED", unlinkedByUserId: owner?.userId ?? "account-closed", version: { increment: 1 } } });
        await emitFacilityEvent(tx, {
          type: "PersonPatientUnlinked", aggregateId: l.id, facilityId: l.facilityId, personId,
          payload: { linkId: l.id, personId, patientId: l.patientId, by: "PERSON", reason: "ACCOUNT_CLOSED" },
        });
      }
      // Week 4a: the pipeline's derived data and the person's confirmed facts go
      // with their documents. Conflicts that a clinician resolved stay with the
      // facility record (they name only ids); open ones are withdrawn.
      await tx.recordConflict.deleteMany({ where: { personId, status: { not: "RESOLVED_BY_CLINICIAN" } } });
      // Bridged allergies no clinician confirmed are taken back (with the facility's notice) before their entries go.
      await withdrawAllergyBridges(tx, personId, {});
      await tx.patientProvidedRecord.deleteMany({ where: { personId } });
      await tx.documentProcessing.deleteMany({ where: { personId } });
      await tx.personDocument.deleteMany({ where: { personId } });
      await tx.clinicalDocument.deleteMany({ where: { id: { in: deleteLegacy.map((d) => d.id) } } });
      // Referenced uploads are now the facility record's: kept, detached from the Person.
      await tx.clinicalDocument.updateMany({ where: { id: { in: keepLegacy } }, data: { personId: null, legacyFacilityVisible: false } });
      await tx.personContact.deleteMany({ where: { personId } });
      await tx.personIdentifier.deleteMany({ where: { personId } });
      await tx.personConsent.deleteMany({ where: { personId } });
      // Week 4c: the person's shares and the requests about them.
      await tx.accessRequest.deleteMany({ where: { personId } });
      await tx.recordShare.deleteMany({ where: { personId } });
      await tx.personNotification.deleteMany({ where: { personId } });
      await tx.directoryBooking.deleteMany({ where: { personId } });
      // Week 5b: no one acts for or as a closed account; its household places end; open claims go.
      await tx.proxyGrant.updateMany({ where: { OR: [{ memberPersonId: personId }, { proxyPersonId: personId }], status: { in: ["ACTIVE", "PENDING_CONFIRMATION"] } }, data: { status: "REVOKED", revokedAt: now } });
      await tx.householdMember.updateMany({ where: { personId, status: { in: ["ACTIVE", "INVITED", "PENDING_CONSENT", "AWAITING_CLAIM"] } }, data: { status: "LEFT", leftAt: now } });
      await tx.memberClaim.deleteMany({ where: { personId } });
      // Security wave 1: the access history is append-only; erasure is the one way it goes, and a tombstone stays
      // (how many entries of each kind, first and last dates; nothing that identifies anyone).
      const history = await tx.personAccessLogEntry.groupBy({ by: ["kind"], where: { personId }, _count: { _all: true }, _min: { createdAt: true }, _max: { createdAt: true } });
      if (history.length) {
        await tx.accessHistoryTombstone.create({ data: {
          entries: history.reduce((n, h) => n + h._count._all, 0),
          firstAt: history.reduce<Date | null>((d, h) => (h._min.createdAt && (!d || h._min.createdAt < d) ? h._min.createdAt : d), null),
          lastAt: history.reduce<Date | null>((d, h) => (h._max.createdAt && (!d || h._max.createdAt > d) ? h._max.createdAt : d), null),
          kinds: Object.fromEntries(history.map((h) => [h.kind, h._count._all])),
        } });
      }
      await tx.$executeRaw`SELECT set_config('aarogya.erasure', 'on', true)`;
      await tx.personAccessLogEntry.deleteMany({ where: { personId } });
      await tx.$executeRaw`SELECT set_config('aarogya.erasure', 'off', true)`;
      // RAG Phase 7, step 7.5: the AI follows the closure. The person's own AI index (their uploads, PERSON-owned) and
      // their own AI interactions go (sources cascade; read logs explicitly); others' interactions about them keep only
      // metadata, with no text and no link to the person; facility records' index rows stay (records retention) without
      // the link; their retrieval-cache rows go.
      const userIds = (await tx.personAccount.findMany({ where: { personId }, select: { userId: true } })).map((a) => a.userId);
      await tx.ragEmbedding.deleteMany({ where: { personId, ownerType: "PERSON" } });
      await tx.ragChunk.deleteMany({ where: { personId, ownerType: "PERSON" } });
      await tx.ragDocument.deleteMany({ where: { personId, ownerType: "PERSON" } });
      await tx.ragEmbedding.updateMany({ where: { personId }, data: { personId: null } });
      await tx.ragChunk.updateMany({ where: { personId }, data: { personId: null } });
      await tx.ragDocument.updateMany({ where: { personId }, data: { personId: null } });
      const own = (await tx.aiInteraction.findMany({ where: { userId: { in: userIds } }, select: { id: true } })).map((i) => i.id);
      await tx.aiTextReadLog.deleteMany({ where: { interactionId: { in: own } } });
      await tx.aiInteraction.deleteMany({ where: { id: { in: own } } });
      await tx.aiInteraction.updateMany({ where: { personId }, data: { personId: null, questionCiphertext: null, answerCiphertext: null } });
      await tx.aiRetrievalCache.deleteMany({ where: { userId: { in: userIds } } });
      await tx.personAccount.updateMany({ where: { personId, endedAt: null }, data: { endedAt: now } });
      await tx.person.update({ where: { id: personId }, data: { purgedAt: now, displayName: "Closed account", dateOfBirth: null, dobPrecision: null, sex: null, version: { increment: 1 } } });
      // Security wave 1: the erasure's stored objects, queued in the same transaction, and its ledger entry (so it can be
      // re-applied after a backup restore).
      await queueObjectDeletions(tx, objectRefs, "PERSON_ERASURE");
      await tx.deletionLedgerEntry.create({ data: { kind: "PERSON_ERASURE", personId, objectCount: objectRefs.length, at: now } });
      await emitDomainEvent(tx, {
        type: "PersonDataPurged", aggregateId: personId, personId,
        payload: { personId, documentsDeleted: docs.length + deleteLegacy.length, documentsKept: keepLegacy.length, linksEnded: live.length },
      });
    });
    // Bytes go after the rows are gone (a failure leaves an orphan object, never a dangling row).
    // Security wave 1: the objects are queued with the erasure (above) and deleted now; any the store refuses are retried
    // by the tick and alerted after repeated failures, never dropped.
    await drainObjectDeletions({ refs: objectRefs });
    await recordAuditEvent("person.account.purged", null, { personId, documentsDeleted: docs.length + deleteLegacy.length, documentsKept: keepLegacy.length });
    out.purged += 1;
    out.documentsDeleted += docs.length + deleteLegacy.length;
    out.documentsKept += keepLegacy.length;
  }
  return out;
}
