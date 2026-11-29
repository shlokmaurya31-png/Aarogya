import type { AiModelKey } from "@/lib/ai/models";

/**
 * Week 4b — the AI modes over one patient's record (docs/RAG_DESIGN.md §1).
 * Who may use each, what it needs, how much retrieval keeps, and which
 * "no record found" threshold applies (§7.3). Pending clinical advisor: each
 * mode's prompt and refusal rules (§9.9).
 */
/** RAG Phase 3, step 3.4: KNOWLEDGE_QA answers from the organisation's approved documents in force (knowledgeAsk.ts), never about a patient. */
export const AI_MODES = ["VISIT_BRIEF", "CHART_QA", "NURSE_HANDOFF", "EXPLAIN_REPORT", "HEALTH_TIMELINE", "PREVISIT_QUESTIONS", "KNOWLEDGE_QA", "PATIENT_QA"] as const;
export type AiMode = (typeof AI_MODES)[number];

export type AiAudience = "STAFF" | "PATIENT";

export interface ModeSpec {
  /** Staff modes stream sentence by sentence; patient modes are buffered whole (§8.2). */
  audience: AiAudience;
  /** Chunks kept after reranking (§7.2). */
  keep: number;
  /** Always add the latest vitals day, the allergy and problem lists, and the live medications (§7.2). */
  context: boolean;
  model: AiModelKey;
  threshold: `ai.threshold.${string}`;
  /**
   * Default threshold in thousandths (the config registry's default), calibrated on the
   * evaluation set with the offline reranker (docs/RAG_DESIGN.md §16.8): every correctly
   * answered question scored ≥ 0.617, the one false match 0.424. Recalibrate on the real
   * reranker's scale before real data.
   */
  defaultThreshold: number;
  /** Words at most (CHART_QA: 150). */
  maxWords: number;
}

export const MODES: Record<AiMode, ModeSpec> = {
  VISIT_BRIEF: { audience: "STAFF", keep: 12, context: true, model: "visit_brief", threshold: "ai.threshold.visit_brief", defaultThreshold: 500, maxWords: 450 },
  CHART_QA: { audience: "STAFF", keep: 8, context: false, model: "chart_qa", threshold: "ai.threshold.chart_qa", defaultThreshold: 500, maxWords: 150 },
  NURSE_HANDOFF: { audience: "STAFF", keep: 12, context: true, model: "nurse_handoff", threshold: "ai.threshold.nurse_handoff", defaultThreshold: 500, maxWords: 400 },
  EXPLAIN_REPORT: { audience: "PATIENT", keep: 8, context: false, model: "explain_report", threshold: "ai.threshold.explain_report", defaultThreshold: 550, maxWords: 350 },
  HEALTH_TIMELINE: { audience: "PATIENT", keep: 12, context: true, model: "health_timeline", threshold: "ai.threshold.health_timeline", defaultThreshold: 550, maxWords: 450 },
  KNOWLEDGE_QA: { audience: "STAFF", keep: 8, context: false, model: "knowledge_qa", threshold: "ai.threshold.knowledge_qa", defaultThreshold: 550, maxWords: 200 },
  PREVISIT_QUESTIONS: { audience: "PATIENT", keep: 8, context: false, model: "previsit_questions", threshold: "ai.threshold.previsit_questions", defaultThreshold: 550, maxWords: 200 },
  // RAG Phase 6b: a person's (or their proxy's) question about their own records, uploads included, in plain language.
  PATIENT_QA: { audience: "PATIENT", keep: 8, context: false, model: "patient_qa", threshold: "ai.threshold.patient_qa", defaultThreshold: 550, maxWords: 200 },
};

export function isAiMode(m: unknown): m is AiMode {
  return typeof m === "string" && (AI_MODES as readonly string[]).includes(m);
}

/** The label every answer carries, in the response and the UI (§9.1). */
export const ADVISORY_LABEL = "AI-generated — advisory only. Check the cited record.";
