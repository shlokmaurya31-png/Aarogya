import { cleanAnswerText } from "./sanitize";
import { aiPaused } from "@/lib/platform/switches";
import { FACILITY_AI_OFF_MESSAGE, facilityAiOff } from "@/lib/ai/facilitySwitch";
import { subjectGate, traceAnswer } from "./subjectGate";
import { prisma } from "@/lib/db";
import { resolveEffectiveInternal } from "@/lib/config/resolver";
import { RecordAiUnavailableError, type AnswerSentence, type RecordSource } from "@/lib/ai/record";
import { answerWithFailover, routeAnswer, type AnswerRoute } from "@/lib/ai/record/registry";
import { identifierSpans, personIdentifiers } from "@/lib/documents/identifiers";
import { EmbeddingUnavailableError } from "@/lib/ai/embeddings";
import { AiAccessError, resolveAiAccess, type AiAccess, type AiActor } from "./access";
import { logRecordAccess } from "@/lib/sharing/accessLog";
import { ADVISORY_LABEL, MODES, type AiMode } from "./modes";
import { aiLanguageEnabled, languageOfAsk } from "@/lib/ai/languages";
import { phrase } from "./phrases";
import { retrieve, type LiveFact, type RetrievedChunk } from "./retrieve";
import { patientSafety } from "./safety";
import { searchedLine } from "./patientPhrases";
import { checkSentence, type SourceText } from "./validate";
import { scopeSql } from "./search";
import { Prisma } from "@prisma/client";
import { logInteraction, logRateLimited, sourceRefsFor } from "./interactions";
import { randomUUID } from "node:crypto";
import { BudgetError, planBudget } from "./budget";
import { tokenEconomy } from "./economy";
import { prepareSources, systemPromptFor, usageOf, type Prepared } from "./prepare";
import { estimateCostMicroUsd, priceTable } from "./prices";
import { assertTokenBudget, checkTokenBudgetAlerts, TOKEN_BUDGET_MESSAGE, TokenBudgetExceededError } from "./tokenBudget";
import { assertPersonTokenBudget, PersonTokenBudgetExceededError } from "./personTokenBudget";

/**
 * Week 4b — one AI request, end to end (docs/RAG_DESIGN.md §8–§9):
 *   rate limits → access (the resolver; 403/404) → patient safety rules →
 *   retrieval (filters first; "no record" without asking the model) → the
 *   answer provider, given numbered sources with identifiers masked → every
 *   sentence validated (citations retrieved, numbers in the cited sources) →
 *   labels per line (verified / patient-provided / translated / handwritten) →
 *   the interaction logged (metadata; text encrypted only where allowed).
 * Nothing is ever written to the record. A staff answer streams sentence by
 * sentence and stops at the first invalid one; a patient answer is buffered
 * and withheld whole if any sentence fails.
 */
export interface AskRequest {
  mode: AiMode;
  patientId: string;
  shareId?: string;
  documentId?: string;
  appointmentId?: string;
  question?: string;
  period?: { from?: string; to?: string };
  language?: string;
  /** RAG Phase 4, step 4.6: the screen's compact context (docs/RAG_ARCHITECTURE.md §11.4). Wording only. */
  context?: CompactContext;
}

/** Recent turns and a short summary, kept by the screen (no server-side conversation). */
export interface CompactContext { summary?: string; turns?: { question: string; answer: string }[] }

/** The compact context as one text, or null; refuses anything but a few short strings (the budget then counts it). */
export function compactContextText(ctx: unknown): string | null {
  if (ctx == null) return null;
  const c = ctx as CompactContext;
  const turns = c.turns ?? [];
  const short = (x: unknown, n: number) => typeof x === "string" && x.length <= n;
  if (typeof ctx !== "object" || !Array.isArray(turns) || turns.length > 4 || (c.summary !== undefined && !short(c.summary, 1000))
    || turns.some((t) => !t || !short(t.question, 600) || !short(t.answer, 1200))) throw new AskError(400, "CONTEXT_INVALID");
  const text = [c.summary ? `Summary: ${c.summary.trim()}` : "", ...turns.map((t) => `Q: ${t.question.trim()}\nA: ${t.answer.trim()}`)].filter(Boolean).join("\n");
  return text || null;
}

export type Outcome = "ANSWERED" | "NO_RECORD" | "REFUSED_SAFETY" | "CITATION_INVALID" | "RATE_LIMITED" | "ERROR" | "LANGUAGE_UNAVAILABLE";
export type Label = "verified" | "patient-provided" | "imported" | "confirmed by proxy" | "translated" | "handwritten" | "not yet confirmed by you" | "approved document" | "pending clinical sign-off";

export interface Citation {
  n: number; chunkId: string; sourceType: string; sourceId: string; origin: "VERIFIED" | "PATIENT_PROVIDED" | "IMPORTED"; translated: boolean; handwritten: boolean;
  recordedAt: string; title: string; link: string;
  /** RAG Phase 6a: the AiInteractionSource id; GET /api/ai/sources/:id opens it only for a caller who may read it now. */
  sourceRef?: string;
}
export interface OutSentence { text: string; citations: number[]; labels: Label[]; kind: "FACT" | "GUIDANCE" }
export interface AskMeta { interactionId: string; mode: AiMode; label: string; language: string }
/** RAG Phase 3: how the question was routed (for the interaction's accounting and the evaluation; no text). */
export interface AskTrace { intent: string; readers: string[]; confidence: string; answeredByReader: boolean; tier?: number; iterations?: number; inputTokens?: number; budget?: number; dropped?: number }
/** RAG Phase 6a: `searched` names what was looked at (categories of record, document classes, live readers; never a value), for the "no record" state. */
export interface AskResult { meta: AskMeta; sentences: OutSentence[]; citations: Citation[]; outcome: Outcome; trace?: AskTrace; searched?: string[] }

/** RAG Phase 6a: what a record answer searched, by category (the scope the caller has now; no value, no name). */
const CATEGORY_WORDS: Record<string, string> = {
  LABS: "lab results", VITALS: "vital signs", PRESCRIPTIONS: "medicines", ALLERGIES: "allergies", DIAGNOSES: "diagnoses and problems", IMAGING: "imaging reports",
  CLINICAL_NOTES: "clinical notes", REFERRALS: "referrals", DISCHARGE_SUMMARIES: "discharge summaries", UPLOADS: "documents the patient shared",
};
export function searchedCategories(segments: readonly { categories: readonly string[] }[]): string[] {
  const have = new Set(segments.flatMap((g) => g.categories));
  return Object.keys(CATEGORY_WORDS).filter((c) => have.has(c)).map((c) => CATEGORY_WORDS[c]);
}

export class AskError extends Error {
  /** RAG Phase 5: `detail` is a sentence the screen may show as it is (the token budget's refusal). Never provider text. */
  constructor(readonly status: 400 | 403 | 404 | 429 | 503, readonly code: string, readonly detail?: string) {
    super(code);
    this.name = "AskError";
  }
}

// ── Rate limits (§8.3) ─────────────────────────────────────────────────────
export const LIMITS = { STAFF: { perMinute: 20, perDay: 400 }, PATIENT: { perMinute: 6, perDay: 60 }, concurrent: 2 } as const;
const inFlight = new Map<string, number>();
/** One more request in flight for this user, until the returned function is called. */
export function holdSlot(userId: string): () => void {
  inFlight.set(userId, (inFlight.get(userId) ?? 0) + 1);
  return () => inFlight.set(userId, Math.max(0, (inFlight.get(userId) ?? 1) - 1));
}

/** Counted on the interaction log, so the limits hold across instances. Shared with the portal assistant (assistant.ts). */
export async function checkLimits(actor: AiActor) {
  const who = actor.kind === "STAFF" ? LIMITS.STAFF : LIMITS.PATIENT;
  const now = Date.now();
  const counted = { userId: actor.userId, outcome: { not: "RATE_LIMITED" as const } };
  const [minute, day] = await Promise.all([
    prisma.aiInteraction.count({ where: { ...counted, createdAt: { gte: new Date(now - 60_000) } } }),
    prisma.aiInteraction.count({ where: { ...counted, createdAt: { gte: new Date(now - 86_400_000) } } }),
  ]);
  if (minute >= who.perMinute || day >= who.perDay) throw new AskError(429, "RATE_LIMITED");
  if (actor.kind === "STAFF") {
    const fac = await prisma.facility.findUnique({ where: { id: actor.facilityId }, select: { organizationId: true } });
    if (fac) {
      const eff = await resolveEffectiveInternal({ key: "ai.daily_request_budget", organizationId: fac.organizationId, facilityId: actor.facilityId, fallbackRaw: "2000" });
      const budget = typeof eff.value === "number" ? eff.value : 2000;
      const used = await prisma.aiInteraction.count({ where: { facilityId: actor.facilityId, outcome: { not: "RATE_LIMITED" }, createdAt: { gte: new Date(now - 86_400_000) } } });
      if (used >= budget) throw new AskError(429, "FACILITY_BUDGET");
    }
  }
  if ((inFlight.get(actor.userId) ?? 0) >= LIMITS.concurrent) throw new AskError(429, "TOO_MANY_CONCURRENT");
}

// ── Sources ─────────────────────────────────────────────────────────────────
interface Source { n: number; chunkId: string; documentId?: string; context: string; text: string; origin: "VERIFIED" | "PATIENT_PROVIDED" | "IMPORTED"; sourceType: string; sourceId: string; recordedAt: Date; handwritten: boolean; translation?: { language: string; text: string }; unconfirmed?: boolean }

function mask(text: string, ids: readonly string[]): string {
  const spans = identifierSpans(text, ids).sort((a, b) => b.start - a.start);
  let out = text;
  for (const s of spans) out = `${out.slice(0, s.start)}[redacted]${out.slice(s.end)}`;
  return out;
}

async function subjectIdentifiers(access: AiAccess): Promise<string[]> {
  const patients = await prisma.patient.findMany({ where: { id: { in: access.subject.patientIds } }, select: { fullName: true, preferredName: true, uhid: true, phone: true } });
  const fromPerson = access.subject.personId ? await personIdentifiers(access.subject.personId) : [];
  return [...new Set([...fromPerson, ...patients.flatMap((p) => [p.fullName, p.preferredName, p.uhid, p.phone])].filter((x): x is string => !!x && x.trim().length >= 3))];
}

function link(audience: "STAFF" | "PATIENT", patientId: string, s: { sourceType: string; sourceId: string }) {
  return audience === "STAFF" ? `/hospital-os/doctor/patients/${patientId}?entry=${s.sourceType}:${s.sourceId}` : `/patient/records?entry=${s.sourceType}:${s.sourceId}`;
}

/**
 * EXPLAIN_REPORT on the patient's own upload. While its facts await review:
 * its read text, read directly (§2), never from the index, every line
 * "not yet confirmed by you". Once the review is done: null, and the
 * confirmed entries (patient-provided) are explained instead.
 */
async function unconfirmedUpload(access: AiAccess, documentId: string): Promise<Source[] | null> {
  if (access.path !== "OWN" || !access.subject.personId) return null;
  const doc = await prisma.personDocument.findFirst({ where: { id: documentId, personId: access.subject.personId, status: "CURRENT", type: { not: "ID_PROOF" } }, select: { id: true, title: true, uploadedAt: true } });
  if (!doc) return null;
  const run = await prisma.documentProcessing.findFirst({ where: { documentId: doc.id }, orderBy: { run: "desc" }, select: { status: true, texts: { orderBy: { pageNo: "asc" }, select: { pageNo: true, text: true, handwritten: true } } } });
  if (run?.status === "COMPLETED") return null;
  return (run?.texts ?? []).map((t, i) => ({
    n: i + 1, chunkId: `upload:${doc.id}:${t.pageNo}`, context: `[Your uploaded report · ${doc.title} · page ${t.pageNo} · not yet confirmed by you]`, text: t.text,
    origin: "PATIENT_PROVIDED", sourceType: "PATIENT_DOCUMENT", sourceId: doc.id, recordedAt: doc.uploadedAt, handwritten: t.handwritten, unconfirmed: true,
  }));
}

function labelsFor(cited: Source[], answerLanguage: string): Label[] {
  const labels = new Set<Label>();
  for (const c of cited) {
    labels.add(c.origin === "VERIFIED" ? "verified" : c.origin === "IMPORTED" ? "imported" : "patient-provided");
    if (c.handwritten) labels.add("handwritten");
    if (c.origin !== "VERIFIED" && c.context.includes("confirmed by proxy")) labels.add("confirmed by proxy");
    if (c.unconfirmed) labels.add("not yet confirmed by you");
  }
  // Sources are English (values as printed); an answer in another language is a translation of them.
  if (answerLanguage !== "en" || cited.some((c) => c.translation)) labels.add("translated");
  return [...labels];
}

// ── The request ─────────────────────────────────────────────────────────────
export interface AskHooks {
  /** Called with each validated sentence as it is released (staff modes stream; patient modes call it after the whole answer passed). */
  onSentence?: (s: OutSentence) => void | Promise<void>;
  onMeta?: (m: AskMeta) => void | Promise<void>;
  /** RAG Phase 1: the surface asking (recorded on the interaction): /api/ai/ask, or /api/chat's record questions. */
  module?: "ASK" | "CHAT";
}

/**
 * RAG Phase 5, step 5.1 — the gateway: one path for every AI answer about a
 * record, in the eight steps of docs/RAG_ARCHITECTURE.md §3.1. Each step runs
 * only if the one before it allowed the request; the order is the security
 * design.
 *
 *   1  session and actor     the caller's role and facility, from the
 *                            session (the route), never the request
 *   2  rate limits, budgets  per user, per facility (requests), here; the
 *                            facility's token budget before a model call (7)
 *   3  access scope          resolveAiAccess(): 403 for a mode the caller
 *                            can't use, 404 for a record they can't see
 *   4  safety, then intent   the patient safety rules; the router (in 5)
 *   5  retrieval             readers, then search, filters first, in SQL;
 *                            "no record" here without a model
 *   6  context and budget    masked sources, deduplicated, compressed, fitted
 *                            to the routed model's budget (prepare.ts)
 *   7  provider              Tier 0 without a model; otherwise the registry's
 *                            route by tier and policy, with failover
 *                            (record/registry.ts)
 *   8  validate, label, log  every sentence checked against the originals,
 *                            labelled, the interaction logged
 *
 * Knowledge Q&A (knowledgeAsk.ts) and the portal assistant's record questions
 * (assistant.ts) follow the same steps through the same registry.
 */
export async function askAi(actor: AiActor, req: AskRequest, hooks: AskHooks = {}): Promise<AskResult> {
  const started = Date.now();
  // Platform console: the global AI kill switch (and maintenance mode) bites on the next request (no cache).
  if (await aiPaused()) throw new AskError(503, "AI_PAUSED");
  // ── Step 1 is the caller's: `actor` comes from the session. Step 2: rate limits and the facility's request budget. ──
  try {
    await checkLimits(actor);
  } catch (err) {
    // A refused request still leaves its metadata (outcome RATE_LIMITED, no text).
    if (err instanceof AskError && err.status === 429) await logRateLimited(actor, req.mode);
    throw err;
  }
  inFlight.set(actor.userId, (inFlight.get(actor.userId) ?? 0) + 1);
  try {
    return await run(actor, req, hooks, started);
  } finally {
    inFlight.set(actor.userId, Math.max(0, (inFlight.get(actor.userId) ?? 1) - 1));
  }
}

/**
 * RAG Phase 7 (3c): a person's AI consent turned off. Staff get 404, as for a patient they can't see (nothing tells them
 * a choice was made); the person's own request gets 403 with, in their language, how to turn it back on. A proxy acting
 * for them gets the plain 403 (only the person can turn it back on).
 */
async function consentOffRefusal(actor: AiActor, req: AskRequest, err: AiAccessError): Promise<AskError> {
  if (err.code !== "AI_AI_DECLINED") return new AskError(err.status, err.code);
  if (actor.kind === "STAFF") return new AskError(404, "NOT_FOUND");
  const own = await prisma.personPatientLink.findFirst({ where: { patientId: req.patientId, status: "ACTIVE", person: { accounts: { some: { userId: actor.userId } } } }, select: { person: { select: { preferredLanguage: true } } } });
  if (!own) return new AskError(403, err.code);
  const language = req.language && /^[a-z]{2}$/.test(req.language) ? req.language : own.person.preferredLanguage ?? "en";
  return new AskError(403, err.code, phrase(language, "consentOff"));
}

async function run(actor: AiActor, req: AskRequest, hooks: AskHooks, started: number): Promise<AskResult> {
  const spec = MODES[req.mode];
  // ── Step 3: the access scope. ──
  let access: AiAccess;
  try {
    access = await resolveAiAccess(actor, { mode: req.mode, patientId: req.patientId, shareId: req.shareId, documentId: req.documentId, period: req.period ? { from: req.period.from ? new Date(req.period.from) : undefined, to: req.period.to ? new Date(req.period.to) : undefined } : undefined });
  } catch (err) {
    if (err instanceof AiAccessError) throw await consentOffRefusal(actor, req, err);
    throw err;
  }
  if ((req.mode === "CHART_QA" || req.mode === "PATIENT_QA") && !req.question) throw new AskError(400, "QUESTION_REQUIRED");
  if (req.mode === "EXPLAIN_REPORT" && !req.documentId) throw new AskError(400, "DOCUMENT_REQUIRED");
  if (req.question && req.mode !== "CHART_QA" && req.mode !== "EXPLAIN_REPORT" && req.mode !== "PATIENT_QA") throw new AskError(400, "QUESTION_NOT_ALLOWED");
  // RAG Phase 4, step 4.6: the compact context, only where there is a question to word. Access runs again on every turn (above).
  const conversationRaw = compactContextText(req.context);
  if (conversationRaw && !req.question) throw new AskError(400, "CONTEXT_NOT_ALLOWED");
  // Week 4c: a staff request that reaches the person's data (a share, or their uploads through the treating hospital) is in their access log.
  if (actor.kind === "STAFF") {
    const personId = access.share?.personId ?? (access.scope.segments.some((g) => g.personId) ? access.subject.personId : null);
    if (personId) {
      await logRecordAccess({
        personId, actorUserId: actor.userId, facilityId: actor.facilityId, surface: "AI_ASK", shareId: access.shareId ?? null, categories: access.share?.categories,
        via: access.share?.via ?? (access.path === "ORG_CONSENT" ? "ORG_CONSENT" : "TREATING"),
      });
    }
  }
  const language = req.language && /^[a-z]{2}$/.test(req.language) ? req.language : spec.audience === "PATIENT" ? (await preferredLanguage(access)) : "en";
  // Minimum necessary: no name, UHID, phone or ABHA number reaches the provider (§9.7) — in the sources, the question, or the context.
  const ids = await subjectIdentifiers(access);
  const askedText = req.question ? mask(req.question, ids) : undefined;
  const conversation = conversationRaw ? mask(conversationRaw, ids) : null;
  const orgId = access.callerOrganizationId ?? access.subject.organizationId ?? null;
  const facId = access.callerFacilityId ?? access.subject.facilityId ?? null;
  // RAG Phase 4, step 4.1: a question or context over its budget is refused before any retrieval, never truncated.
  try {
    await planBudget({ mode: req.mode, model: "mock-record-1", language, system: systemPromptFor({ mode: req.mode, language, conversation: conversation ?? undefined }), question: askedText, history: conversation, organizationId: orgId, facilityId: facId });
  } catch (err) {
    if (err instanceof BudgetError) throw new AskError(400, err.code);
    throw err;
  }
  const space = await prisma.ragEmbeddingSpace.findFirstOrThrow({ where: { status: "ACTIVE" } });
  const interactionId = randomUUID();
  // The context is stored only where the question's text is (same encryption, same retention), never on its own.
  const storedQuestion = req.question ? (conversationRaw ? `${req.question}\n\n[Earlier turns, from the screen]\n${conversationRaw}` : req.question) : null;
  const base = { id: interactionId, actor, access, mode: req.mode, language, question: storedQuestion, space: { model: space.embeddingModel, version: space.embeddingVersion }, started };
  // RAG Phase 6b: a patient-facing answer is labelled in the reader's language: an AI explanation, not a diagnosis.
  const m: AskMeta = { interactionId, mode: req.mode, label: spec.audience === "PATIENT" ? phrase(language, "aiNotDiagnosis") : ADVISORY_LABEL, language };
  // The label and the interaction id go first (§8.2), before any sentence.
  await hooks.onMeta?.(m);

  // RAG Phase 1 accounting: how long retrieval and generation took, and which provider answered.
  const timing: { retrievalMs: number | null; generationMs: number | null; provider: string | null; tier: number } = { retrievalMs: null, generationMs: null, provider: null, tier: 0 };
  let retrieval: Awaited<ReturnType<typeof retrieve>> | null = null;
  let prepared: Prepared | null = null;
  const finish = async (outcome: Outcome, sentences: OutSentence[], sources: Source[], extra: { topScore?: number | null; threshold?: number | null; model?: string; inputTokens?: number; outputTokens?: number; retrieved?: string[] } = {}): Promise<AskResult> => {
    const citedNs = new Set(sentences.flatMap((s) => s.citations));
    const cited = sources.filter((s) => citedNs.has(s.n));
    // RAG Phase 4, step 4.5: the request's cost, from the dated price table; the mock is priced as the model it stands in for.
    const tier = timing.provider ? timing.tier : 0;
    const usage = retrieval?.usage ?? { embeddingTokens: 0, rerankUnits: 0, iterations: 0 };
    const cost = estimateCostMicroUsd(await priceTable(orgId), { model: extra.model ?? "none", pricedAs: tier ? prepared?.model : undefined, inputTokens: extra.inputTokens ?? 0, outputTokens: extra.outputTokens ?? 0, embeddingModel: space.embeddingModel, embeddingTokens: usage.embeddingTokens, rerankUnits: usage.rerankUnits });
    await logInteraction({
      ...base, outcome, answerText: sentences.map((s) => s.text).join("\n"), retrievedChunkIds: extra.retrieved ?? sources.map((s) => s.chunkId), citedChunkIds: cited.map((s) => s.chunkId),
      topScore: extra.topScore ?? null, threshold: extra.threshold ?? null, model: extra.model ?? "none", inputTokens: extra.inputTokens ?? 0, outputTokens: extra.outputTokens ?? 0,
      // What the answer rested on: one row per source given to the model, cited or not; never text.
      sources: sources.map((s) => ({ rank: s.n, cited: citedNs.has(s.n), chunkId: s.chunkId, ragDocumentId: s.documentId ?? null, sourceType: s.sourceType, sourceId: s.sourceId, origin: s.origin, recordedAt: s.recordedAt })),
      accounting: { module: hooks.module ?? "ASK", intent: retrieval?.plan ? `${req.mode}:${retrieval.plan.intent}` : req.mode, tier, provider: timing.provider, retrievalMs: timing.retrievalMs, generationMs: timing.generationMs, embeddingTokens: usage.embeddingTokens, rerankUnits: usage.rerankUnits, cacheHits: 0, estimatedCostMicroUsd: cost },
    });
    // Security wave 1: a staff answer about a patient read their record: in the record-access log (and the person's own).
    if (actor.kind === "STAFF" && req.patientId && sources.length > 0) {
      const { recordStaffAccess } = await import("@/lib/audit/recordAccess");
      await recordStaffAccess({ actorUserId: actor.userId, actorRole: actor.role, facilityId: actor.facilityId, patientId: req.patientId, surface: "AI_ANSWER" });
    }
    // RAG Phase 5, step 3f: the 80% and 100% alerts, once per facility per 24 hours (after the tokens are logged).
    if (extra.inputTokens || extra.outputTokens) await checkTokenBudgetAlerts(access.callerFacilityId);
    const refs = await sourceRefsFor(interactionId);
    // Staff answers already streamed what passed; everything else is released now, whole.
    if (spec.audience === "PATIENT" || (outcome !== "ANSWERED" && outcome !== "CITATION_INVALID")) for (const s of sentences) await hooks.onSentence?.(s);
    return {
      meta: m, sentences, outcome,
      ...(retrieval?.plan || prepared ? { trace: { intent: retrieval?.plan?.intent ?? req.mode, readers: retrieval?.plan?.readers ?? [], confidence: retrieval?.plan?.confidence ?? "NONE", answeredByReader: !!retrieval?.answeredByReader, tier, iterations: usage.iterations, inputTokens: extra.inputTokens ?? 0, ...(prepared ? { budget: prepared.budget.maxInput, dropped: prepared.dropped } : {}) } } : {}),
      citations: cited.map((s) => ({ n: s.n, chunkId: s.chunkId, sourceType: s.sourceType, sourceId: s.sourceId, origin: s.origin, translated: !!s.translation || language !== "en", handwritten: s.handwritten, recordedAt: s.recordedAt.toISOString(), title: s.context.replace(/^\[|\]$/g, ""), link: link(spec.audience, access.subject.patientId, s), ...(refs.get(s.n) ? { sourceRef: refs.get(s.n) } : {}) })),
      searched: searchedCategories(access.scope.segments),
    };
  };
  const guidance = (key: Parameters<typeof phrase>[1]): OutSentence => ({ text: phrase(language, key), citations: [], labels: [], kind: "GUIDANCE" });
  // RAG Phase 6b: the fixed, deterministic lines (no model wording), marked pending clinical sign-off.
  const fixed = (key: "emergency" | "critical"): OutSentence => ({ ...guidance(key), labels: ["pending clinical sign-off"] });
  // RAG Phase 6b: a patient's "no record" says, in plain language, what was searched (the categories they may see).
  const noRecordLines = (): OutSentence[] => spec.audience === "PATIENT"
    ? [guidance("noRecord"), { text: searchedLine(language, [...new Set(access.scope.segments.flatMap((g) => g.categories))]), citations: [], labels: [], kind: "GUIDANCE" }]
    : [guidance("noRecord")];

  // ── Step 4: patient safety rules first: an urgent symptom gets the fixed emergency message and nothing else. ──
  if (spec.audience === "PATIENT") {
    const v = patientSafety(req.question);
    if (v === "URGENT") return finish("REFUSED_SAFETY", [fixed("emergency")], []);
    if (v !== "OK") return finish("REFUSED_SAFETY", [guidance("askCareTeam")], []);
  }

  // ── Step 4b (RAG Phase 7, 3b): AI Q&A in a language not yet switched on says so, in that language, and offers English. ──
  const askLanguage = languageOfAsk(language, req.question);
  if (!(await aiLanguageEnabled(askLanguage))) {
    // The sentence itself offers English; the outcome tells a screen to show "Ask in English".
    return finish("LANGUAGE_UNAVAILABLE", [{ text: phrase(askLanguage, "languageUnavailable"), citations: [], labels: [], kind: "GUIDANCE" }], []);
  }

  // ── Step 5: retrieval (the router's plan, the readers, the search; "no record" without a model). ──
  let sources: Source[] = [];
  const upload = req.mode === "EXPLAIN_REPORT" && req.documentId ? await unconfirmedUpload(access, req.documentId) : null;
  try {
    if (upload) {
      sources = upload;
      if (!sources.length) return finish("NO_RECORD", noRecordLines(), []);
    } else {
      let reportSourceIds: string[] | undefined;
      if (req.mode === "EXPLAIN_REPORT") {
        // The report must be in the caller's scope, or it doesn't exist for them.
        const n = Number((await prisma.$queryRaw<{ n: bigint }[]>(Prisma.sql`SELECT count(*) AS n FROM "RagChunk" c WHERE ${scopeSql(access.scope)} AND c."sourceId" = ${req.documentId!}`))[0].n);
        if (!n) throw new AskError(404, "NOT_FOUND");
        reportSourceIds = [req.documentId!];
        // The patient's own reviewed upload: its confirmed entries are the report.
        if (access.path === "OWN" && access.subject.personId) {
          const confirmed = await prisma.patientProvidedRecord.findMany({ where: { personId: access.subject.personId, documentId: req.documentId!, status: "ACTIVE" }, select: { id: true } });
          reportSourceIds.push(...confirmed.map((r) => r.id));
        }
      }
      const visitReason = req.appointmentId ? (await prisma.appointment.findFirst({ where: { id: req.appointmentId, patientId: { in: access.subject.patientIds } }, select: { reason: true } }))?.reason ?? undefined : undefined;
      const r0 = Date.now();
      retrieval = await retrieve(access, { question: req.question, visitReason, reportSourceIds });
      timing.retrievalMs = Date.now() - r0;
      if (retrieval.noRecord) return finish("NO_RECORD", noRecordLines(), [], { topScore: retrieval.topScore, threshold: retrieval.threshold, retrieved: retrieval.candidateIds });
      // RAG Phase 3, step 3.7: structured facts first, then passages, then the other live facts.
      const items: (RetrievedChunk | LiveFact)[] = [...retrieval.structured, ...retrieval.chunks, ...retrieval.live];
      sources = items.map((c, i) => ({
        n: i + 1, chunkId: c.chunkId, ...("documentId" in c ? { documentId: c.documentId } : {}), context: c.context, text: c.text, origin: c.origin, sourceType: c.sourceType, sourceId: c.sourceId, recordedAt: c.recordedAt,
        handwritten: "handwritten" in c ? c.handwritten : false,
        ...("translatedText" in c && c.translatedText && c.translationLanguage === language ? { translation: { language, text: c.translatedText } } : {}),
      }));
    }
  } catch (err) {
    if (err instanceof EmbeddingUnavailableError) throw new AskError(503, "PROVIDER_UNAVAILABLE");
    throw err;
  }

  const masked: (RecordSource & { documentId?: string; structured: boolean })[] = sources.map((s, i) => ({ n: s.n, chunkId: s.chunkId, context: mask(s.context, ids), text: mask(s.text, ids), ...(s.translation ? { translation: { language: s.translation.language, text: mask(s.translation.text, ids) } } : {}), ...(s.documentId ? { documentId: s.documentId } : {}), structured: !upload && i < (retrieval?.structured.length ?? 0) }));
  const srcOf = new Map(sources.map((s) => [s.n, s]));

  // ── Step 6b (RAG Phase 7b, 2a): the one subject gate, on the evidence that would answer, before Tier 0 or any model ──
  // (the upload being explained included). A reader's facts: typed subjects only; an allergy list whatever the medicine.
  const hasStructured = masked.some((m) => m.structured);
  const gate = subjectGate({
    path: "RECORD", question: req.question, evidence: sources.map((s) => `${s.context}\n${s.text}`), audience: spec.audience, accessPath: access.path,
    typedOnly: hasStructured, ignore: retrieval?.plan?.readers.includes("ALLERGIES") ? ["MEDICINE"] : [],
  });
  if (!gate.ok) return finish("NO_RECORD", noRecordLines(), [], { topScore: retrieval?.topScore ?? null, threshold: retrieval?.threshold ?? null, retrieved: sources.map((s) => s.chunkId) });

  // ── Step 7, Tier 0: no model. RAG Phase 4: a staff lookup its readers answered in full is answered from their facts, one cited line each, with no model.
  // RAG Phase 5, step 5.2: in any of the eleven languages, from a template: a fixed opening line in the reader's language
  // (GUIDANCE, no fact), then the facts as recorded (values exactly as in the source, labelled translated).
  if (tokenEconomy() && retrieval?.answeredByReader && spec.audience === "STAFF" && !conversation) {
    const facts = masked.filter((m) => m.structured);
    const lines: OutSentence[] = facts.map((f) => ({ text: cleanAnswerText(f.text.replace(/\s*\n\s*/g, "; ")), citations: [f.n], kind: "FACT", labels: labelsFor([srcOf.get(f.n)!], language) }));
    if (lines.length && language !== "en") lines.unshift(guidance("fromRecords"));
    const byN0 = new Map(facts.map((f) => [f.n, { n: f.n, text: f.text, context: f.context } as SourceText]));
    if (lines.length && lines.every((l) => checkSentence({ text: l.text, citations: l.citations, kind: l.kind }, byN0).ok)) {
      for (const l of lines) await hooks.onSentence?.(l);
      traceAnswer("tier0", "RECORD");
      return finish("ANSWERED", lines, sources, { topScore: retrieval.topScore, threshold: retrieval.threshold, model: "none", retrieved: sources.map((s) => s.chunkId) });
    }
  }

  // RAG Phase 5, step 3f: the facility's daily token budget. Only a model call is refused; Tier 0 above never reaches here.
  if (actor.kind === "STAFF") {
    // RAG Phase 8b, decision 2d: AI turned off for this facility refuses the model call; Tier 0 above still answered.
    if (await facilityAiOff(actor.facilityId)) throw new AskError(503, "FACILITY_AI_OFF", FACILITY_AI_OFF_MESSAGE);
    try {
      await assertTokenBudget(actor.facilityId);
    } catch (err) {
      if (!(err instanceof TokenBudgetExceededError)) throw err;
      await finish("RATE_LIMITED", [], sources, { retrieved: sources.map((s) => s.chunkId) });
      throw new AskError(429, "FACILITY_TOKEN_BUDGET", TOKEN_BUDGET_MESSAGE);
    }
  } else {
    // RAG Phase 6a, 3b: the person's daily token budget, for a patient-facing request: the person it is about (a proxy's
    // counts against the member). Only a model call is refused; nothing above this line used a model.
    try {
      await assertPersonTokenBudget(access.subject.personId, language, actor.userId);
    } catch (err) {
      if (!(err instanceof PersonTokenBudgetExceededError)) throw err;
      await finish("RATE_LIMITED", [], sources, { retrieved: sources.map((s) => s.chunkId) });
      throw new AskError(429, "PERSON_TOKEN_BUDGET", err.message);
    }
  }

  // ── Step 7: the provider by tier and policy (record/registry.ts): Tier 2 for every record mode; real data only to a
  // provider whose flag allows it; failover within the tier only. ──
  let answer;
  let route: AnswerRoute;
  try {
    route = routeAnswer({ mode: req.mode, risk: retrieval?.plan?.risk, real: access.permit.real });
  } catch (err) {
    if (err instanceof RecordAiUnavailableError) {
      await finish("ERROR", [], sources, { retrieved: sources.map((s) => s.chunkId) });
      throw new AskError(503, err.code);
    }
    throw err;
  }
  const provider = route.provider;
  timing.tier = route.tier;
  // ── Step 6: context and token budget, for the routed model. ──
  try {
    prepared = await prepareSources({ mode: req.mode, language, question: askedText, conversation, providerId: provider.id, model: route.model, organizationId: orgId, facilityId: facId, sources: masked });
  } catch (err) {
    if (err instanceof BudgetError) {
      // The structured facts alone don't fit: refused, never answered from a part of them.
      await finish("ERROR", [], sources, { retrieved: sources.map((s) => s.chunkId) });
      throw new AskError(400, err.code);
    }
    throw err;
  }
  const provided = prepared.provided;
  const answerReq = { mode: req.mode, audience: spec.audience, language, question: askedText, sources: provided, ...(conversation ? { conversation } : {}) };
  timing.provider = provider.id;
  const g0 = Date.now();
  try {
    traceAnswer("model", "RECORD");
    answer = await answerWithFailover(route, answerReq, access.permit);
    timing.generationMs = Date.now() - g0;
  } catch (err) {
    timing.generationMs = Date.now() - g0;
    if (err instanceof RecordAiUnavailableError) {
      await finish("ERROR", [], sources, { retrieved: sources.map((s) => s.chunkId) });
      throw new AskError(503, err.code);
    }
    throw err;
  }
  const used = usageOf(answerReq, answer);
  const extra = { topScore: retrieval?.topScore ?? null, threshold: retrieval?.threshold ?? null, model: answer.model, inputTokens: used.inputTokens, outputTokens: used.outputTokens, retrieved: sources.map((s) => s.chunkId) };
  if (answer.outcome !== "ANSWERED") {
    return finish(answer.outcome, answer.outcome === "NO_RECORD" ? noRecordLines() : [guidance("askCareTeam")], sources, extra);
  }

  // ── Step 8: validate, sentence by sentence, against the original sources the provider was given (never a compressed copy); label each.
  const givenNs = new Set(provided.map((p) => p.n));
  const byN = new Map([...prepared.originals.values()].filter((p) => givenNs.has(p.n)).map((p) => [p.n, { n: p.n, text: p.text, context: p.context } as SourceText]));
  const srcByN = new Map(sources.map((s) => [s.n, s]));
  const released: OutSentence[] = [];
  const out: OutSentence[] = upload ? [guidance("unconfirmed")] : [];
  for (const raw of answer.sentences as AnswerSentence[]) {
    // RAG Phase 7 (7.2): no link, citation marker or hidden character in an answer's text, whatever a source said.
    const s = { ...raw, text: cleanAnswerText(raw.text) };
    const check = checkSentence(s, byN);
    if (!check.ok) {
      if (spec.audience === "PATIENT") return finish("CITATION_INVALID", [], sources, extra);
      return finish("CITATION_INVALID", released, sources, extra);
    }
    const os: OutSentence = { text: s.text, citations: s.citations, kind: s.kind, labels: s.kind === "FACT" ? labelsFor(s.citations.map((n) => srcByN.get(n)!), language) : [] };
    out.push(os);
    released.push(os);
    if (spec.audience === "STAFF") await hooks.onSentence?.(os);
  }
  // RAG Phase 6b: a patient answer that cites a critical value opens with the fixed "contact your doctor or emergency
  // services now" line (no model wording; pending clinical sign-off). The cited lines follow as validated.
  if (spec.audience === "PATIENT") {
    const cited = new Set(out.flatMap((o) => o.citations));
    if ([...cited].some((n) => { const src = srcByN.get(n); return !!src && /\bcritical value\b/i.test(`${src.context}\n${src.text}`); })) out.unshift(fixed("critical"));
  }
  return finish("ANSWERED", out, sources, extra);
}

async function preferredLanguage(access: AiAccess): Promise<string> {
  if (!access.subject.personId) return "en";
  return (await prisma.person.findUnique({ where: { id: access.subject.personId }, select: { preferredLanguage: true } }))?.preferredLanguage ?? "en";
}
