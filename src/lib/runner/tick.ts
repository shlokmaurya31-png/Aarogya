import { dispatchPendingDomainEvents, type DispatchResult } from "@/lib/events/dispatcher";
import { sweepMfaReminders } from "@/lib/auth/mfaReminders";
import { purgeFailedSignIns } from "@/lib/auth/failedSignIns";
import { purgeRateLimitBuckets } from "@/lib/auth/rateLimit";
import { drainObjectDeletions } from "@/lib/storage/deletionQueue";
import { requestMetricsRollup } from "@/lib/platform/metrics/schedule";
import { purgeExpiredUploads } from "@/lib/patient/experience/resumableUpload";
import { tickWorkflows, type TickResult } from "@/lib/workflows/engine";
import { sweepMedicationSchedule, type SweepResult } from "@/lib/hospital/marSweep";
import { sweepDelegationExpiry } from "@/lib/patient/experience/delegationSweep";
import { purgeClosedPersons } from "@/lib/person/closure";
import { resumeStalledDocumentSteps } from "@/lib/documents/pipeline";
import { purgeRetiredEmbeddings, runReembedTick } from "@/lib/rag/reembed";
import { purgeLapsedAiIndexes } from "@/lib/rag/indexer";
import { purgeExpiredAiInteractions } from "@/lib/rag/interactions";
import { sweepConsentLapses } from "@/lib/person/consentLapse";
import { sweepShareExpiry } from "@/lib/sharing/shares";
import { sweepAccessRequestExpiry } from "@/lib/sharing/requests";
import { sweepAccessSummaries } from "@/lib/person/notifications";
import { sweepFollowUpReminders } from "@/lib/clinic/followUps";
import { sweepCriticalAlerts } from "@/lib/lab/criticalAlerts";
import { sweepReminders } from "@/lib/reminders/reminders";
import { purgeCollectionAddresses } from "@/lib/lab/results";
import { sweepNextSlots } from "@/lib/doctors/slots";
import { purgeVerificationDocuments } from "@/lib/doctors/verification";
import { sweepComingOfAge } from "@/lib/household/comingOfAge";
import { sweepExpiredCardShares } from "@/lib/insurance/cardShares";
import { sweepStaleCheckIns } from "@/lib/insurance/checkin";
import { sweepCheckInOpen } from "@/lib/insurance/notify";
import { registerAllConsumers } from "./consumers";
import { sweepExpiredLeases } from "@/lib/hospital/offline/service";
import { escalateOfflineConflicts } from "@/lib/hospital/offline/queue";
import { sweepKnowledgeSchedule } from "@/lib/knowledge/publish";
import { backfillShadowText } from "@/lib/rag/shadow";
import { sweepRetrievalCache } from "@/lib/rag/retrievalCache";
import { sweepEndedSessions } from "@/lib/auth/sessions";
import { runDueActions } from "@/lib/platform/actions";
import { purgeWebAuthnChallenges } from "@/lib/platform/passkeys";
import { recordJobRun, purgeJobRuns } from "@/lib/platform/jobRuns";
import { purgeErrorGroups } from "@/lib/platform/errorGroups";

/**
 * Workflow spine §3.1 — one bounded unit of background work, used by the local
 * worker (`npm run worker`) and by POST /api/cron/tick:
 *   1. dispatch pending domain events (claims with FOR UPDATE SKIP LOCKED,
 *      per-aggregate order by seq; reaps abandoned claims first);
 *   2. fire due workflow timers and run runnable workflow instances;
 *   3. sweep the MAR: DUE doses past their grace become MISSED (§3.4);
 *   4. expire family delegations past their expiresAt (§3.4);
 *   5. purge closed accounts past their grace period (Phase 0);
 *   6. resume document-pipeline steps whose claim went stale (Week 4a);
 *   7. one re-embed batch per embedding space being built, and the purge of
 *      retired spaces' embeddings after their grace period (Week 4b);
 *   8. consents decided before an 18th birthday lapse; the AI index of a
 *      lapsed AI consent goes after its 90-day window; retained AI text past
 *      its expiry is cleared and AI metadata past a year deleted (Week 4b);
 *   9. shares past their validity expire, and undecided access requests
 *      past their 7 days (Week 4c).
 * Safe to run concurrently with itself: every claim is SKIP LOCKED + token
 * guarded and every consumer is idempotent.
 */
export interface RunTickOptions {
  now?: Date;
  /** Wall-clock budget for the whole tick. */
  budgetMs?: number;
  eventBatchSize?: number;
  workflowBatchSize?: number;
  marBatchSize?: number;
}

export interface RunTickResult {
  consumers: string[];
  events: DispatchResult;
  workflows: TickResult;
  mar: SweepResult;
  delegations: { expired: number };
  /** Phase 0: closed accounts whose 30-day grace period has ended. */
  closures: { purged: number; deferredForLegalHold: number; documentsDeleted: number; documentsKept: number };
  /** Week 4a: document-pipeline steps resumed after a stale claim. */
  documents: { resumed: number };
  /** Week 4b: chunks embedded into spaces being built; retired embeddings purged. */
  embeddings: { embedded: number; purged: number };
  /** Week 4b: consents lapsed at 18; AI index documents removed after a lapse window. */
  consents: { lapsed: number; aiIndexPurged: number };
  /** Week 4b: retained AI text cleared at expiry; AI interaction metadata deleted after a year. */
  aiInteractions: { textPurged: number; deleted: number };
  /** Week 4c: shares and access requests that expired. */
  sharing: { sharesExpired: number; requestsExpired: number; accessSummaries: number };
  /** Week 5a: next-slot projections refreshed; verification documents deleted 90 days after the decision. */
  doctors: { slotsRefreshed: number; documentsPurged: number };
  /** Week 5b: managers told 30 days before a child turns 18; guardian grants lapsed on the day. */
  households: { noticed: number; cameOfAge: number };
  clinics: { followUpReminders: number };
  reminders: { sent: number; ended: number };
  /** Labs: home-collection addresses deleted 30 days after collection. */
  labs: { addressesPurged: number };
  insurance: { cardSharesEnded: number; checkInsLapsed: number; checkInNotices: number };
  /** Flagship 2, step 5: ward devices' dose leases past their expiry. Flagship 4b: CRITICAL conflicts open 15 minutes, escalated to the pharmacists. */
  offline: { leasesExpired: number; conflictsEscalated: number };
  /** RAG Phase 2: approved knowledge versions published at their effective date; published ones expired at their expiry date. */
  knowledge: { published: number; expired: number };
  /** RAG Phase 3: chunks given their shadow text (romanised words, canonical medicine names) this tick. */
  shadowText: { updated: number };
  retrievalCacheSwept: number;
  /** RAG Phase 7b (ASVS V3.3): session rows ended more than 30 days ago. */
  sessionsSwept: number;
  /** Platform console: dangerous actions past their wait (command centre §16.2: 1 hour, single owner). */
  consoleActionsRun: number;
  /** Command centre §16.3, §18.3–18.4: housekeeping: expired WebAuthn challenges, job runs and error groups past 30 days. */
  webauthnChallengesPurged: number;
  /** Decision 3b: authenticator setup reminders queued and emailed. */
  mfaReminders: { created: number; emailed: number };
  /** Decision 2b (Phase 8b): failed sign-in rows past their 90 days. */
  failedSignInsPurged: number;
  rateLimitBucketsPurged: number;
  objectDeletions: { deleted: number; waiting: number };
  /** Console 2: whether this tick asked for the hour's metrics rollup (once an hour). */
  metricsRollupRequested: boolean;
  durationMs: number;
  /** True when a batch limit was hit, i.e. there may be more work now. */
  moreWork: boolean;
}

/**
 * Command centre §18.3: every tick is recorded in PlatformJobRun (start, duration, outcome, and each step's counts as
 * numbers only), kept 30 days: the console's cron and worker history, and the retention jobs' record (closures
 * purged, AI text cleared, sessions swept…). A failure is recorded by its error class, then rethrown.
 */
export async function runTick(opts: RunTickOptions = {}): Promise<RunTickResult> {
  const startedAt = new Date();
  try {
    const result = await runTickSteps(opts);
    await recordJobRun("tick", startedAt, "OK", result).catch(() => undefined);
    return result;
  } catch (err) {
    await recordJobRun("tick", startedAt, "FAILED", {}, err instanceof Error ? err.name : "Error").catch(() => undefined);
    throw err;
  }
}

async function runTickSteps(opts: RunTickOptions = {}): Promise<RunTickResult> {
  const started = Date.now();
  const budgetMs = opts.budgetMs ?? 25_000;
  const eventBatchSize = opts.eventBatchSize ?? 100;
  const workflowBatchSize = opts.workflowBatchSize ?? 100;
  const marBatchSize = opts.marBatchSize ?? 500;
  const consumers = registerAllConsumers();

  const events = await dispatchPendingDomainEvents({ now: opts.now, batchSize: eventBatchSize, maxDurationMs: Math.floor(budgetMs * 0.7) });
  const remaining = Math.max(1, budgetMs - (Date.now() - started));
  const workflows = remaining > 0
    ? await tickWorkflows({ now: opts.now, batchSize: workflowBatchSize })
    : { timersFired: 0, escalated: 0, instancesRun: 0 };
  const mar = Date.now() - started < budgetMs
    ? await sweepMedicationSchedule({ now: opts.now, batchSize: marBatchSize })
    : { missed: 0 };
  const delegations = Date.now() - started < budgetMs ? await sweepDelegationExpiry({ now: opts.now }) : { expired: 0 };
  const closures = Date.now() - started < budgetMs ? await purgeClosedPersons({ now: opts.now }) : { purged: 0, deferredForLegalHold: 0, documentsDeleted: 0, documentsKept: 0 };
  const documents = Date.now() - started < budgetMs ? await resumeStalledDocumentSteps({ now: opts.now }) : { resumed: 0 };
  const embeddings = Date.now() - started < budgetMs
    ? { embedded: (await runReembedTick()).embedded, purged: (await purgeRetiredEmbeddings({ now: opts.now })).deleted }
    : { embedded: 0, purged: 0 };
  const consents = Date.now() - started < budgetMs
    ? { lapsed: (await sweepConsentLapses({ now: opts.now })).lapsed, aiIndexPurged: (await purgeLapsedAiIndexes({ now: opts.now })).purged }
    : { lapsed: 0, aiIndexPurged: 0 };
  const aiInteractions = Date.now() - started < budgetMs ? await purgeExpiredAiInteractions({ now: opts.now }) : { textPurged: 0, deleted: 0 };
  const sharing = Date.now() - started < budgetMs
    ? {
      sharesExpired: (await sweepShareExpiry({ now: opts.now })).expired,
      requestsExpired: (await sweepAccessRequestExpiry({ now: opts.now })).expired,
      // 4c answers: yesterday's (India day) access summary to each person whose record was opened.
      accessSummaries: (await sweepAccessSummaries({ now: opts.now })).queued,
    }
    : { sharesExpired: 0, requestsExpired: 0, accessSummaries: 0 };
  const doctors = Date.now() - started < budgetMs
    ? { slotsRefreshed: (await sweepNextSlots({ now: opts.now })).refreshed, documentsPurged: (await purgeVerificationDocuments({ now: opts.now })).purged, uploadsPurged: (await purgeExpiredUploads({ now: opts.now })).purged }
    : { slotsRefreshed: 0, documentsPurged: 0, uploadsPurged: 0 };
  const households = Date.now() - started < budgetMs ? await sweepComingOfAge({ now: opts.now }) : { noticed: 0, cameOfAge: 0 };
  // Clinic first: tomorrow's follow-ups, one reminder each, on an opted-in channel only.
  const clinics = Date.now() - started < budgetMs ? { followUpReminders: (await sweepFollowUpReminders({ now: opts.now })).queued } : { followUpReminders: 0 };
  // Patient experience: medicine reminders the person turned on (one per dose time, never in quiet hours).
  const reminders = Date.now() - started < budgetMs ? await sweepReminders({ now: opts.now }) : { sent: 0, ended: 0 };
  // Clinic pilot: critical alerts nobody acknowledged in 15 minutes are escalated (or the patient told).
  const criticalAlerts = Date.now() - started < budgetMs ? await sweepCriticalAlerts({ now: opts.now }) : { escalated: 0, patientsTold: 0 };
  const labs = { addressesPurged: Date.now() - started < budgetMs ? (await purgeCollectionAddresses({ now: opts.now })).purged : 0, criticalEscalated: criticalAlerts.escalated, criticalPatientsTold: criticalAlerts.patientsTold };
  // Week 5c: card shares past their expiry, check-ins nobody arrived for, and "check-in is open" notices.
  const insurance = Date.now() - started < budgetMs
    ? { cardSharesEnded: (await sweepExpiredCardShares(opts.now)).ended, checkInsLapsed: (await sweepStaleCheckIns(opts.now)).lapsed, checkInNotices: (await sweepCheckInOpen(opts.now)).queued }
    : { cardSharesEnded: 0, checkInsLapsed: 0, checkInNotices: 0 };
  const offline = Date.now() - started < budgetMs
    ? { leasesExpired: (await sweepExpiredLeases({ now: opts.now })).expired, conflictsEscalated: (await escalateOfflineConflicts({ now: opts.now })).escalated }
    : { leasesExpired: 0, conflictsEscalated: 0 };
  const knowledge = Date.now() - started < budgetMs ? await sweepKnowledgeSchedule({ now: opts.now }) : { published: 0, expired: 0 };
  const shadowText = Date.now() - started < budgetMs ? await backfillShadowText() : { updated: 0 };
  // RAG Phase 4: expired knowledge retrieval cache rows (a live row is never used past its expiry anyway).
  const retrievalCacheSwept = Date.now() - started < budgetMs ? await sweepRetrievalCache(opts.now ?? new Date()) : 0;
  const sessionsSwept = Date.now() - started < budgetMs ? await sweepEndedSessions(opts.now ?? new Date()) : 0;
  const consoleActionsRun = Date.now() - started < budgetMs ? await runDueActions(opts.now ?? new Date()) : 0;
  const webauthnChallengesPurged = Date.now() - started < budgetMs ? await purgeWebAuthnChallenges(opts.now ?? new Date()) + await purgeJobRuns(opts.now ?? new Date()) + await purgeErrorGroups(opts.now ?? new Date()) : 0;
  const mfaReminders = Date.now() - started < budgetMs ? await sweepMfaReminders({ now: opts.now }) : { created: 0, emailed: 0 };
  const failedSignInsPurged = Date.now() - started < budgetMs ? await purgeFailedSignIns(opts.now ?? new Date()) : 0;
  // Security wave 1: rate-limit and lockout counters whose window and block have ended.
  const rateLimitBucketsPurged = Date.now() - started < budgetMs ? await purgeRateLimitBuckets(opts.now ?? new Date()) : 0;
  // Security wave 1: erased objects the store refused before, retried (alerted after repeated failures).
  const objectDeletions = Date.now() - started < budgetMs ? await drainObjectDeletions({ now: opts.now }) : { deleted: 0, waiting: 0 };
  const metricsRollupRequested = Date.now() - started < budgetMs ? await requestMetricsRollup(opts.now ?? new Date()) : false;

  return {
    consumers,
    events,
    workflows,
    mar,
    delegations,
    closures,
    documents,
    embeddings,
    consents,
    aiInteractions,
    sharing,
    doctors,
    households,
    clinics,
    reminders,
    labs,
    insurance,
    offline,
    knowledge,
    shadowText,
    retrievalCacheSwept,
    sessionsSwept,
    consoleActionsRun,
    webauthnChallengesPurged,
    mfaReminders,
    failedSignInsPurged,
    rateLimitBucketsPurged,
    objectDeletions,
    metricsRollupRequested,
    durationMs: Date.now() - started,
    moreWork: events.claimed >= eventBatchSize || workflows.timersFired >= workflowBatchSize || workflows.instancesRun >= workflowBatchSize || mar.missed >= marBatchSize,
  };
}
