import { z } from "zod";
import { assertNoSensitiveData } from "@/lib/events/sensitiveGuard";
import {
  ConfigError, CONFIG_LIMITS, assertJsonBounds, escalationSchema, formSchema,
  type KeySpec, type Scope, type ValueType,
} from "./types";

/**
 * Phase D8 — the configuration key registry (§6/§7).
 *
 * The CLOSED set of legal configuration keys. Arbitrary keys are refused. Each key
 * has a value type, the scopes it may be set at, an optional system default, a
 * strict validator, and a canonicalizer. Keys are either EXACT or belong to a small
 * number of TEMPLATED families (e.g. `workflow.{key}.sla`) whose dynamic segment is
 * a bounded slug. No key stores executable content or secrets.
 */

const ALL: Scope[] = ["ORGANIZATION", "FACILITY", "DEPARTMENT"];
const slug = "[a-z0-9][a-z0-9_.-]{0,80}";

// ── Spec builders ────────────────────────────────────────────────────────────
function boolean(opts: { scopes?: Scope[]; default?: boolean; description: string; platformOnly?: boolean }): KeySpec {
  return {
    valueType: "BOOLEAN", scopes: opts.scopes ?? ALL, hasDefault: opts.default !== undefined,
    default: opts.default === undefined ? "" : String(opts.default), description: opts.description,
    sensitivity: "LOW", platformOnly: opts.platformOnly ?? false,
    parse: (raw) => { if (raw !== "true" && raw !== "false") throw new ConfigError(`Expected boolean, got "${raw}".`); return raw === "true"; },
    normalize: (raw) => { const v = raw.trim().toLowerCase(); if (v !== "true" && v !== "false") throw new ConfigError("Boolean must be true or false."); return v; },
  };
}
function number(opts: { scopes?: Scope[]; default?: number; min?: number; max?: number; description: string; platformOnly?: boolean }): KeySpec {
  const schema = z.number().int().min(opts.min ?? 0).max(opts.max ?? 1_000_000_000);
  return {
    valueType: "NUMBER", scopes: opts.scopes ?? ALL, hasDefault: opts.default !== undefined,
    default: opts.default === undefined ? "" : String(opts.default), description: opts.description,
    sensitivity: "LOW", platformOnly: opts.platformOnly ?? false,
    parse: (raw) => { const n = Number(raw); const r = schema.safeParse(n); if (!r.success) throw new ConfigError(`Invalid number: ${r.error.issues[0]?.message}`); return n; },
    normalize: (raw) => { const n = Number(raw.trim()); const r = schema.safeParse(n); if (!r.success) throw new ConfigError(`Invalid number: ${r.error.issues[0]?.message}`); return String(n); },
  };
}
function str(opts: { scopes?: Scope[]; default?: string; maxLen?: number; description: string; platformOnly?: boolean }): KeySpec {
  const max = opts.maxLen ?? 200;
  return {
    valueType: "STRING", scopes: opts.scopes ?? ALL, hasDefault: opts.default !== undefined,
    default: opts.default ?? "", description: opts.description, sensitivity: "LOW", platformOnly: opts.platformOnly ?? false,
    parse: (raw) => { if (raw.length > max) throw new ConfigError(`String exceeds ${max} chars.`); assertNoSensitiveData({ value: raw }); return raw; },
    normalize: (raw) => { if (raw.length > max) throw new ConfigError(`String exceeds ${max} chars.`); assertNoSensitiveData({ value: raw }); return raw; },
  };
}
function enumSpec(values: readonly string[], opts: { scopes?: Scope[]; default?: string; description: string; platformOnly?: boolean }): KeySpec {
  return {
    valueType: "ENUM", scopes: opts.scopes ?? ALL, hasDefault: opts.default !== undefined,
    default: opts.default ?? "", description: opts.description, sensitivity: "LOW", platformOnly: opts.platformOnly ?? false, enumValues: values,
    parse: (raw) => { if (!values.includes(raw)) throw new ConfigError(`Expected one of ${values.join("|")}.`); return raw; },
    normalize: (raw) => { const v = raw.trim(); if (!values.includes(v)) throw new ConfigError(`Expected one of ${values.join("|")}.`); return v; },
  };
}
const DURATION_RE = /^(\d+)(s|m|h|d)?$/;
function toSeconds(raw: string): number {
  const m = DURATION_RE.exec(raw.trim());
  if (!m) throw new ConfigError(`Invalid duration "${raw}" (use e.g. 30, 30s, 15m, 4h, 1d).`);
  const n = Number(m[1]);
  const mult = m[2] === "m" ? 60 : m[2] === "h" ? 3600 : m[2] === "d" ? 86400 : 1;
  const secs = n * mult;
  if (secs <= 0 || secs > CONFIG_LIMITS.MAX_DURATION_SECONDS) throw new ConfigError(`Duration must be 1..${CONFIG_LIMITS.MAX_DURATION_SECONDS} seconds.`);
  return secs;
}
function duration(opts: { scopes?: Scope[]; default?: number; description: string; platformOnly?: boolean }): KeySpec {
  return {
    valueType: "DURATION", scopes: opts.scopes ?? ALL, hasDefault: opts.default !== undefined,
    default: opts.default === undefined ? "" : String(opts.default), description: opts.description, sensitivity: "LOW", platformOnly: opts.platformOnly ?? false,
    parse: (raw) => toSeconds(raw), // returns seconds (number)
    normalize: (raw) => String(toSeconds(raw)),
  };
}
function json(schema: z.ZodTypeAny, opts: { scopes?: Scope[]; description: string; platformOnly?: boolean }): KeySpec {
  const validate = (raw: string): unknown => {
    if (raw.length > CONFIG_LIMITS.MAX_JSON_BYTES) throw new ConfigError(`JSON config exceeds ${CONFIG_LIMITS.MAX_JSON_BYTES} bytes.`);
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { throw new ConfigError("Value is not valid JSON."); }
    assertJsonBounds(parsed);
    assertNoSensitiveData(parsed); // no secrets/PHI/blobs, at any depth
    const r = schema.safeParse(parsed);
    if (!r.success) throw new ConfigError(`Invalid JSON config: ${r.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
    return r.data;
  };
  return {
    valueType: "JSON", scopes: opts.scopes ?? ALL, hasDefault: false, default: "",
    description: opts.description, sensitivity: "LOW", platformOnly: opts.platformOnly ?? false,
    parse: validate,
    normalize: (raw) => JSON.stringify(validate(raw)),
  };
}

// ── Exact keys ───────────────────────────────────────────────────────────────
const EXACT: Record<string, KeySpec> = {
  // A representative concrete SLA metric (mirrors hospital/sla.ts metrics) with a
  // registry-level system default.
  "sla.critical_result_ack": duration({ default: 900, description: "SLA to acknowledge a critical result (default 15m)." }),
  "sla.admission_assessment": duration({ default: 3600, description: "SLA to complete an admission assessment (default 60m)." }),
  "queue.triage.max_wait": duration({ default: 1800, description: "Max triage queue wait before attention (default 30m)." }),
  // Workflow spine §3.4: the MAR sweep marks a DUE dose MISSED this long after its time.
  "mar.missed_grace": duration({ default: 3600, description: "How long after its scheduled time a dose may still be recorded before the MAR sweep marks it missed (default 60m)." }),
  "billing.auto_write_off.enabled": boolean({ default: false, description: "Whether small-balance auto write-off is enabled." }),
  // Batch 5: how charges posted after the invoice is issued are collected.
  // Phase 0: how long after the last encounter a facility counts as "treating"
  // the patient for person-level data (uploads the person chose to share).
  // Per facility; the platform maximum is 90 days.
  "identity.care_window_opd_days": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 30, min: 0, max: 90, description: "Days after the last outpatient (non-IPD) encounter during which the facility has a care relationship with the patient (max 90)." }),
  "identity.care_window_ipd_days": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 30, min: 0, max: 90, description: "Days after discharge during which the facility has a care relationship with the patient; the admission itself always counts (max 90)." }),
  // Phase 0 (insider-takeover fix): a phone staff set or changed can't receive a link code for this long.
  "identity.staff_phone_hold_days": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 7, min: 0, max: 90, description: "Days after staff set or change a record's phone during which it can't receive a link code (in-person verification still works)." }),
  // Week 4b — the AI assistant over the record (docs/RAG_DESIGN.md §6–§8, §11).
  "ai.enabled": boolean({ scopes: ["ORGANIZATION", "FACILITY"], default: false, description: "Whether staff at this facility may use the AI assistant over patient records. Off until an admin turns it on; real data also needs the platform's real-data switch and the patient's consent." }),
  "ai.threshold.visit_brief": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 500, min: 0, max: 1000, description: "\"No record found\" threshold for the visit brief, in thousandths of the best rerank score." }),
  "ai.threshold.chart_qa": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 500, min: 0, max: 1000, description: "\"No record found\" threshold for chart Q&A, in thousandths of the best rerank score." }),
  "ai.threshold.nurse_handoff": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 500, min: 0, max: 1000, description: "\"No record found\" threshold for the nurse handoff, in thousandths of the best rerank score." }),
  "ai.threshold.explain_report": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 550, min: 0, max: 1000, description: "\"No record found\" threshold for explain-my-report (patient-facing: never below the staff thresholds), in thousandths." }),
  "ai.threshold.health_timeline": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 550, min: 0, max: 1000, description: "\"No record found\" threshold for the health timeline (patient-facing: never below the staff thresholds), in thousandths." }),
  "ai.threshold.previsit_questions": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 550, min: 0, max: 1000, description: "\"No record found\" threshold for pre-visit questions (patient-facing: never below the staff thresholds), in thousandths." }),
  "ai.threshold.patient_qa": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 550, min: 0, max: 1000, description: "RAG Phase 6b: \"No record found\" threshold for a patient's questions about their own records (patient-facing: never below the staff thresholds), in thousandths." }),
  "ai.threshold.knowledge_qa": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 550, min: 0, max: 1000, description: "\"Not in the documents\" threshold for knowledge Q&A, in thousandths of the best rerank score (calibrated on the evaluation's development split: answerable ≥ 618, unanswerable ≤ 504)." }),
  "ai.staff_text_retention_days": number({ scopes: ["ORGANIZATION"], default: 90, min: 1, max: 90, description: "Days staff AI question and answer text is kept (encrypted) for safety review before it is purged (max 90)." }),
  "ai.daily_token_budget": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 5_000_000, min: 0, max: 1_000_000_000, description: "RAG Phase 5: model tokens (input and output) a facility's AI requests may use over 24 hours, on top of the request budget. At 80% the facility's administrators are alerted (an event and a notification); at 100% answers that need a model are refused, while answers from the structured records (Tier 0) carry on." }),
  "ai.person_daily_token_budget": number({ scopes: ["ORGANIZATION"], platformOnly: true, default: 200_000, min: 0, max: 100_000_000, description: "RAG Phase 6a: model tokens (input and output) one person's patient-facing AI requests may use over a rolling 24 hours, their own and their household proxies' together. Platform administrators only. At 100% answers that need a model are refused with a message in the person's language; answers that need no model carry on. A person in several organisations gets the lowest." }),
  "ai.daily_request_budget": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 2000, min: 0, max: 1_000_000, description: "AI requests a facility may make per day, all staff together." }),
  // RAG Phase 3, step 3.1 (docs/RAG_ARCHITECTURE.md §7.1): candidate counts, tuned on the evaluation's development split only.
  "ai.retrieval.vector_candidates": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 40, min: 5, max: 200, description: "Nearest chunks by vector distance taken as retrieval candidates." }),
  "ai.retrieval.keyword_candidates": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 40, min: 5, max: 200, description: "Best keyword matches taken as retrieval candidates." }),
  "ai.retrieval.rerank_candidates": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 30, min: 5, max: 100, description: "Fused candidates sent to the reranker." }),
  "ai.retrieval.keep": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 8, min: 3, max: 20, description: "Passages kept for a question (chart Q&A, explain my report, pre-visit questions, knowledge Q&A)." }),
  "ai.retrieval.keep_context": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 12, min: 3, max: 30, description: "Passages kept for the visit brief, the nurse handoff and the health timeline." }),
  // RAG Phase 4, step 4.1: the token budget for sources, per mode (src/lib/rag/budget.ts); it can only be lowered from the default.
  "ai.budget.visit_brief.context_tokens": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 8000, min: 200, max: 8000, description: "Tokens of sources at most for this mode's request (structured facts first, then passages by rank). Lower only." }),
  "ai.budget.chart_qa.context_tokens": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 3000, min: 200, max: 3000, description: "Tokens of sources at most for this mode's request (structured facts first, then passages by rank). Lower only." }),
  "ai.budget.nurse_handoff.context_tokens": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 8000, min: 200, max: 8000, description: "Tokens of sources at most for this mode's request (structured facts first, then passages by rank). Lower only." }),
  "ai.budget.explain_report.context_tokens": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 4000, min: 200, max: 4000, description: "Tokens of sources at most for this mode's request (structured facts first, then passages by rank). Lower only." }),
  "ai.budget.health_timeline.context_tokens": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 8000, min: 200, max: 8000, description: "Tokens of sources at most for this mode's request (structured facts first, then passages by rank). Lower only." }),
  "ai.budget.patient_qa.context_tokens": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 3000, min: 200, max: 3000, description: "Tokens of sources at most for this mode's request (structured facts first, then passages by rank). Lower only." }),
  "ai.budget.previsit_questions.context_tokens": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 3000, min: 200, max: 3000, description: "Tokens of sources at most for this mode's request (structured facts first, then passages by rank). Lower only." }),
  "ai.budget.knowledge_qa.context_tokens": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 3000, min: 200, max: 3000, description: "Tokens of sources at most for this mode's request (structured facts first, then passages by rank). Lower only." }),
  "ai.retrieval.max_iterations": number({ scopes: ["ORGANIZATION", "FACILITY"], default: 1, min: 1, max: 3, description: "RAG Phase 4: retrieval passes at most for one question. Above 1, a near miss (just below the no-record threshold) is retried over a wider candidate pool, never a wider scope, and the better pass kept. Default 1: on the mock reranker a second pass changed no evaluation answer and raised the retrieval p95 by ~65 ms." }),
  "ai.compression.semantic": boolean({ scopes: ["ORGANIZATION"], default: false, description: "RAG Phase 4: model-based compression of passages that do not fit the budget after deterministic compression. Off by default; used only where every critical fact survives, and the original stays the citation." }),
  "ai.price_table": json(z.object({ asOf: z.string(), confirmed: z.boolean(), status: z.string().max(80).optional(), sources: z.array(z.string().url()).max(10).optional(), models: z.record(z.string(), z.object({ inputPerMTok: z.number().min(0), outputPerMTok: z.number().min(0) })), embeddings: z.record(z.string(), z.object({ perMTok: z.number().min(0) })), rerankPerMTok: z.number().min(0) }), { scopes: ["ORGANIZATION"], description: "RAG Phase 4, step 4.5: the dated price table the per-request cost estimate uses (US dollars). Defaults in src/lib/rag/prices.ts: checked against the providers' pages 2026-11-24, pending owner confirmation (RAG Phase 5, step 3e)." }),
  "ai.lapsed_consent_index_days": number({ scopes: ["ORGANIZATION"], default: 90, min: 0, max: 90, description: "Days a lapsed AI consent's index is kept (so confirming needs no rebuild) before it is deleted (max 90)." }),
  // RAG Phase 1 (decided 2026-11-17): knowledge documents carry no patient data but may be the hospital's own confidential material.
  "ai.knowledge.external_providers": boolean({ scopes: ["ORGANIZATION"], default: false, description: "Whether this organisation's knowledge documents (SOPs, policies, references) may be sent to an external AI provider. Off by default; patient data is governed separately (the real-data switch and each provider's own flag)." }),
  "billing.late_charge.document_type": enumSpec(["SUPPLEMENTARY_INVOICE", "DEBIT_NOTE"], { scopes: ["ORGANIZATION", "FACILITY"], default: "SUPPLEMENTARY_INVOICE", description: "Document that collects charges posted after the encounter's invoice is issued, linked to the original." }),
};

// ── Templated families ───────────────────────────────────────────────────────
const TEMPLATES: { pattern: RegExp; spec: KeySpec }[] = [
  { pattern: new RegExp(`^workflow\\.${slug}\\.enabled$`), spec: boolean({ default: true, description: "Whether this workflow is enabled at this scope." }) },
  { pattern: new RegExp(`^workflow\\.${slug}\\.sla$`), spec: duration({ description: "Effective SLA (seconds) for this workflow's SLA step; falls back to the workflow version's own SLA when unset." }) },
  { pattern: new RegExp(`^workflow\\.${slug}\\.priority$`), spec: enumSpec(["ROUTINE", "URGENT", "STAT"], { default: "ROUTINE", description: "Default priority for tasks this workflow creates." }) },
  { pattern: new RegExp(`^workflow\\.${slug}\\.escalation$`), spec: json(escalationSchema, { description: "Declarative escalation policy (who/when/intent). Delivery is a later phase." }) },
  { pattern: new RegExp(`^sla\\.${slug}$`), spec: duration({ description: "A named operational SLA (seconds)." }) },
  { pattern: new RegExp(`^escalation\\.${slug}$`), spec: json(escalationSchema, { description: "A named declarative escalation policy." }) },
  { pattern: new RegExp(`^alert\\.${slug}\\.enabled$`), spec: boolean({ default: true, description: "Whether this alert is enabled at this scope." }) },
  { pattern: new RegExp(`^alert\\.${slug}\\.severity$`), spec: enumSpec(["INFO", "WARNING", "CRITICAL"], { default: "WARNING", description: "Configured severity for this alert." }) },
  { pattern: new RegExp(`^alert\\.${slug}\\.cooldown$`), spec: duration({ default: 3600, description: "Minimum time between repeats of this alert." }) },
  { pattern: new RegExp(`^queue\\.${slug}\\.default_priority$`), spec: enumSpec(["ROUTINE", "URGENT", "STAT"], { default: "ROUTINE", description: "Default priority for entries in this queue." }) },
  { pattern: new RegExp(`^queue\\.${slug}\\.max_wait$`), spec: duration({ description: "Max wait for this queue before escalation/attention." }) },
  { pattern: new RegExp(`^billing\\.${slug}\\.enabled$`), spec: boolean({ default: false, description: "Whether this billing rule is enabled." }) },
  { pattern: new RegExp(`^billing\\.${slug}\\.param$`), spec: number({ description: "A bounded numeric parameter for an approved billing rule (never a formula)." }) },
  { pattern: new RegExp(`^tariff\\.${slug}\\.override_minor$`), spec: number({ description: "Facility-specific tariff override in minor currency units; canonical calculation stays in Billing." }) },
  { pattern: new RegExp(`^package\\.${slug}\\.enabled$`), spec: boolean({ default: true, description: "Whether this package is available at this scope." }) },
  { pattern: new RegExp(`^form\\.${slug}\\.definition$`), spec: json(formSchema, { description: "A strict declarative form definition (fields/labels/types/validation)." }) },
  { pattern: new RegExp(`^department\\.${slug}\\.param$`), spec: number({ description: "A bounded department-level operational parameter." }) },
  { pattern: new RegExp(`^role\\.${slug}\\.responsible$`), spec: str({ scopes: ALL, maxLen: 80, description: "The responsible role mapping for a workflow/queue/escalation (final authorization stays with C4)." }) },
  // Phase D10 — Command Center interpretation thresholds. These configure only how a
  // metric's STATUS (WATCH/WARNING/CRITICAL) is interpreted per hospital; they never
  // change the canonical computed number. Units depend on the metric (percent, seconds,
  // or count) and are documented in docs/COMMAND_CENTER_METRICS.md.
  // Metric keys are camelCase, so this family allows mixed-case slugs.
  { pattern: /^commandCenter\.[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.warning$/, spec: number({ max: 1_000_000_000, description: "Command Center WARNING threshold for a metric (percent/seconds/count per metric)." }) },
  { pattern: /^commandCenter\.[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.critical$/, spec: number({ max: 1_000_000_000, description: "Command Center CRITICAL threshold for a metric (percent/seconds/count per metric)." }) },
];

/** Resolve a key to its spec, or undefined if the key is not in the registry. */
export function resolveKeySpec(key: string): KeySpec | undefined {
  if (typeof key !== "string" || key.length === 0 || key.length > 200) return undefined;
  if (EXACT[key]) return EXACT[key];
  for (const t of TEMPLATES) if (t.pattern.test(key)) return t.spec;
  return undefined;
}

export function isKnownConfigKey(key: string): boolean {
  return resolveKeySpec(key) !== undefined;
}

/** For the UI: exact keys + template descriptors (never used to write). */
export function listRegistry(): { exact: { key: string; valueType: ValueType; scopes: Scope[]; description: string; default: string | null }[]; templates: { pattern: string; valueType: ValueType; description: string }[] } {
  return {
    exact: Object.entries(EXACT).map(([key, s]) => ({ key, valueType: s.valueType, scopes: s.scopes, description: s.description, default: s.hasDefault ? s.default : null })),
    templates: TEMPLATES.map((t) => ({ pattern: t.pattern.source, valueType: t.spec.valueType, description: t.spec.description })),
  };
}
