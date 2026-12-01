import { prisma } from "@/lib/db";
import { switchOn } from "@/lib/platform/switches";
import { issuePermit } from "./documents/permit";
import { realDataEnabled } from "./dataPolicy";
import type { ProcessingPermit } from "./documents/types";
import { issueAiPermit } from "./record/permit";
import type { AiPermit } from "./record/types";

/**
 * Week 4a — the real-data switch (docs/DOCUMENT_PIPELINE_DESIGN.md §11,
 * docs/RAG_DESIGN.md §11; docs/PRE_LAUNCH_CHECKLIST.md).
 *
 * A Person's data reaches the document pipeline or an AI provider only when:
 *   - the Person is SYNTHETIC (demo and gate data), or
 *   - the Person is REAL, the global switch is on (AI_REAL_DATA_ENABLED=true,
 *     off by default and to stay off until the checklist's blocking items are
 *     done), AND the person granted the purpose's consent.
 * Anything else is refused with a closed reason, never silently processed.
 */
export const REAL_DATA_PURPOSES = ["DOCUMENT_PROCESSING", "AI_ASSISTANCE"] as const;
export type RealDataPurpose = (typeof REAL_DATA_PURPOSES)[number];
export type RealDataRefusal = "REAL_DATA_DISABLED" | "CONSENT_REQUIRED" | "PERSON_NOT_ACTIVE";

export { realDataEnabled };

export async function mayProcessPersonData(personId: string, purpose: RealDataPurpose, env = process.env): Promise<{ allowed: true; real: boolean } | { allowed: false; reason: RealDataRefusal }> {
  const person = await prisma.person.findUnique({ where: { id: personId }, select: { status: true, dataClassification: true } });
  if (!person || person.status !== "ACTIVE") return { allowed: false, reason: "PERSON_NOT_ACTIVE" };
  if (person.dataClassification === "SYNTHETIC") return { allowed: true, real: false };
  if (!realDataEnabled(env)) return { allowed: false, reason: "REAL_DATA_DISABLED" };
  const consent = await prisma.personConsent.findFirst({ where: { personId, purpose, status: "ACTIVE" }, select: { decision: true } });
  return consent?.decision === "GRANTED" ? { allowed: true, real: true } : { allowed: false, reason: "CONSENT_REQUIRED" };
}

/**
 * The document pipeline's gate: a ProcessingPermit (the only way to call a
 * document provider) when mayProcessPersonData allows DOCUMENT_PROCESSING.
 */
export async function documentProcessingPermit(personId: string, env = process.env): Promise<{ allowed: true; permit: ProcessingPermit } | { allowed: false; reason: RealDataRefusal }> {
  const r = await mayProcessPersonData(personId, "DOCUMENT_PROCESSING", env);
  return r.allowed ? { allowed: true, permit: issuePermit(personId, r.real) } : r;
}

// ── Week 4b: the AI over the record (docs/RAG_DESIGN.md §11) ─────────────────

export type AiRefusal = RealDataRefusal | "AI_DECLINED" | "AI_CONSENT_LAPSED" | "NOT_FOUND";

/** Whose data, for the AI: a facility record (its facility's classification) or a Person's own. */
export type AiDataOwner = { facilityId: string; patientId: string } | { personId: string };

/** The person's current AI_ASSISTANCE decision; LAPSED when their last one lapsed at 18 and they haven't chosen since. */
export async function aiDecision(personId: string): Promise<"GRANTED" | "DECLINED" | "LAPSED" | null> {
  const row = await prisma.personConsent.findFirst({ where: { personId, purpose: "AI_ASSISTANCE", status: { in: ["ACTIVE", "LAPSED"] } }, orderBy: { decidedAt: "desc" }, select: { decision: true, status: true } });
  if (!row) return null;
  return row.status === "LAPSED" ? "LAPSED" : row.decision;
}

/**
 * May the AI index, embed or answer over this owner's data? An explicit
 * decline, or a consent that lapsed at 18, always refuses, synthetic data
 * included. SYNTHETIC data needs
 * nothing more. REAL data needs the switch on AND the Person's AI_ASSISTANCE
 * consent (a facility record's Person is its ACTIVE link's; a record with no
 * Person can't consent, so it is refused).
 *
 * RAG Phase 6b: `explicitConsent` — the AI answering a person (their own records, a proxy's, the portal assistant) is
 * OFF until the person turns it on: their GRANTED decision is needed, synthetic data included (CONSENT_REQUIRED
 * otherwise). Indexing and the staff paths keep the rule above.
 */
export async function mayUseAiOver(owner: AiDataOwner, env = process.env, opts: { explicitConsent?: boolean } = {}): Promise<{ allowed: true; real: boolean; personId: string | null } | { allowed: false; reason: AiRefusal }> {
  if ("personId" in owner) {
    const person = await prisma.person.findUnique({ where: { id: owner.personId }, select: { status: true, dataClassification: true } });
    if (!person) return { allowed: false, reason: "NOT_FOUND" };
    if (person.status !== "ACTIVE") return { allowed: false, reason: "PERSON_NOT_ACTIVE" };
    const decision = await aiDecision(owner.personId);
    if (decision === "DECLINED") return { allowed: false, reason: "AI_DECLINED" };
    if (decision === "LAPSED") return { allowed: false, reason: "AI_CONSENT_LAPSED" };
    if (opts.explicitConsent && decision !== "GRANTED") return { allowed: false, reason: "CONSENT_REQUIRED" };
    if (person.dataClassification === "SYNTHETIC") return { allowed: true, real: false, personId: owner.personId };
    if (!realDataEnabled(env)) return { allowed: false, reason: "REAL_DATA_DISABLED" };
    // Platform console: the console's key must be on too (docs/PLATFORM_CONSOLE_DESIGN.md §4; both keys, fail closed).
    if (!(await switchOn("REAL_DATA"))) return { allowed: false, reason: "REAL_DATA_DISABLED" };
    return decision === "GRANTED" ? { allowed: true, real: true, personId: owner.personId } : { allowed: false, reason: "CONSENT_REQUIRED" };
  }
  const facility = await prisma.facility.findUnique({ where: { id: owner.facilityId }, select: { dataClassification: true } });
  if (!facility) return { allowed: false, reason: "NOT_FOUND" };
  const link = await prisma.personPatientLink.findFirst({ where: { patientId: owner.patientId, facilityId: owner.facilityId, status: "ACTIVE" }, select: { personId: true, person: { select: { status: true } } } });
  const decision = link ? await aiDecision(link.personId) : null;
  if (decision === "DECLINED") return { allowed: false, reason: "AI_DECLINED" };
  if (decision === "LAPSED") return { allowed: false, reason: "AI_CONSENT_LAPSED" };
  if (facility.dataClassification === "SYNTHETIC") return { allowed: true, real: false, personId: link?.personId ?? null };
  if (!realDataEnabled(env)) return { allowed: false, reason: "REAL_DATA_DISABLED" };
  if (!(await switchOn("REAL_DATA"))) return { allowed: false, reason: "REAL_DATA_DISABLED" };
  if (!link || link.person.status !== "ACTIVE") return { allowed: false, reason: "CONSENT_REQUIRED" };
  return decision === "GRANTED" ? { allowed: true, real: true, personId: link.personId } : { allowed: false, reason: "CONSENT_REQUIRED" };
}

/** The AI's gate: a permit (the only way to call an embedding or answer provider), or a closed refusal. */
export async function aiAssistancePermit(owner: AiDataOwner, env = process.env, opts: { explicitConsent?: boolean } = {}): Promise<{ allowed: true; permit: AiPermit; real: boolean; personId: string | null } | { allowed: false; reason: AiRefusal }> {
  const r = await mayUseAiOver(owner, env, opts);
  if (!r.allowed) return r;
  const subject = "personId" in owner ? `person:${owner.personId}` : `patient:${owner.patientId}`;
  return { ...r, permit: issueAiPermit(subject, r.real) };
}

/**
 * RAG Phase 1 — a permit for an organisation's knowledge text (SOPs, policies,
 * references): no person, so no consent applies and it is never "real" patient
 * data. Whether an external provider may receive it is the organisation's own
 * setting, ai.knowledge.external_providers (default off), checked where the
 * text is embedded (src/lib/rag/embedCache.ts). Knowledge ingestion (Phase 2)
 * issues it only for a version that passed the identifier check.
 */
export function knowledgePermit(organizationId: string): AiPermit {
  return issueAiPermit(`knowledge:${organizationId}`, false);
}
