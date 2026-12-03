import Anthropic from "@anthropic-ai/sdk";
import { AI_MODES } from "../../../src/lib/rag/modes";
import { aiModel } from "../../../src/lib/ai/models";
import { requestShapeProblems } from "../../../src/lib/ai/modelCapabilities";
import { claudeRecordAnswer } from "../../../src/lib/ai/record/claude";
import { issueAiPermit } from "../../../src/lib/ai/record/permit";
import { ClaudeDocumentClient, claudeExtraction, claudeOcr, claudeTagging, claudeTranslation } from "../../../src/lib/ai/documents/claude";
import { issuePermit } from "../../../src/lib/ai/documents/permit";
import { voyageEmbeddings, VOYAGE_DEFAULTS } from "../../../src/lib/ai/embeddings/voyage";
import { realDataEnabled } from "../../../src/lib/ai/dataPolicy";

/**
 * The provider contract test's real-API mode (docs/PHASE8_REAL_PROVIDER_PLAN.md, step 1).
 *
 * One minimal SYNTHETIC request per request shape the app makes, built by the app's own code and sent through the real
 * SDKs: every record-answer mode (on the model the configuration picks for it), the five document helpers (OCR, its
 * retry, translation, extraction, medicine tagging), and Voyage's query embedding, document embedding and rerank.
 * Each shape passes when the provider accepts it (no 4xx) and the app's own parser accepts the answer; the body is
 * also checked against the documented rules before it's sent.
 *
 *   refuses   unless REAL_PROVIDER_CONFIRM=yes, and whenever the real-data switch is on. Every input below is a fixed
 *             synthetic constant; the permits say synthetic. Nothing from any database is sent.
 *   transport "real" (the providers' APIs; needs ANTHROPIC_API_KEY, and VOYAGE_API_KEY for Voyage's shapes, else they're
 *             SKIPPED) or "mock" (a local stand-in that answers like each API: tests the harness itself, no network)
 *   never     prints a key: every detail is scrubbed of the keys in use
 */
export type Transport = "real" | "mock";
export interface ShapeResult { shape: string; provider: "anthropic" | "voyage"; status: "PASS" | "FAIL" | "SKIPPED"; detail: string; ms: number }
type Env = Record<string, string | undefined>;

export const SYNTHETIC = {
  question: "Latest hemoglobin?",
  sources: [{ n: 1, chunkId: "synthetic-c1", context: "[Lab result · Hemoglobin · 2026-10-01 · verified · SYNTHETIC]", text: "Hemoglobin 11.2 g/dL (reference 12.0 - 15.5), low." }],
  translateText: "⟦P1⟧ is low",
  extractText: "Hb 11.2 g/dL",
  tagText: "Metformin 500 mg",
  // A 1x1 white PNG: the OCR shapes need an image; it carries nothing.
  png: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64"),
  embedDocs: ["Change a soiled wound dressing at once, using sterile technique."],
  embedQuery: "How often is a soiled dressing changed?",
};

/** Why the harness must not run, or null. */
export function contractRefusal(env: Env, transport: Transport): string | null {
  if (env.REAL_PROVIDER_CONFIRM !== "yes") return "Refusing: set REAL_PROVIDER_CONFIRM=yes to send synthetic requests to the providers (or to run the mock transport).";
  if (realDataEnabled(env)) return "Refusing: the real-data switch is on (AI_REAL_DATA_ENABLED=true). It must be off; this harness sends synthetic data only.";
  if (transport === "real" && !env.ANTHROPIC_API_KEY) return "Pending: no ANTHROPIC_API_KEY. Nothing was sent.";
  return null;
}

function scrubber(env: Env) {
  const keys = [env.ANTHROPIC_API_KEY, env.VOYAGE_API_KEY].filter((k): k is string => !!k && k.length >= 8);
  return (s: string) => keys.reduce((t, k) => t.split(k).join("[key]"), s).slice(0, 300);
}

// ── the mock transport: answers like each API, and records what was sent ──
const toolInputs: Record<string, unknown> = {
  page_transcription: { lines: [{ text: "Hb 11.2 g/dL", bbox: [0, 0, 1, 1], confidence: 0.99 }], language: "en", script: "Latn", handwritten: false, confidence: 0.99 },
  translation: { text: "⟦P1⟧ कम है" },
  facts: { facts: [] },
  medicine_names: { names: ["Metformin"] },
};
function mockAnthropicFetch(sent: Record<string, unknown>[]): typeof fetch {
  return (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    sent.push(body);
    const tools = body.tools as { name: string }[] | undefined;
    const content = tools?.length
      ? [{ type: "tool_use", id: "toolu_mock", name: tools[0].name, input: toolInputs[tools[0].name] ?? {} }]
      : [{ type: "text", text: JSON.stringify({ outcome: "ANSWERED", sentences: [{ text: SYNTHETIC.sources[0].text, citations: [1], kind: "FACT" }] }) }];
    return new Response(JSON.stringify({ id: "msg_mock", type: "message", role: "assistant", model: body.model, content, stop_reason: tools?.length ? "tool_use" : "end_turn", stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } }), { status: 200, headers: { "content-type": "application/json", "request-id": "req_mock" } });
  }) as typeof fetch;
}
function mockVoyageFetch(): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { input?: string[]; documents?: string[] };
    if (String(url).endsWith("/embeddings")) return new Response(JSON.stringify({ data: (body.input ?? []).map((_, index) => ({ index, embedding: new Array(VOYAGE_DEFAULTS.dims).fill(0.01) })) }), { status: 200 });
    return new Response(JSON.stringify({ data: (body.documents ?? []).map((_, index) => ({ index, relevance_score: 0.5 })) }), { status: 200 });
  }) as typeof fetch;
}

export async function runProviderContract(opts: { transport: Transport; env?: Env }): Promise<ShapeResult[]> {
  const env = opts.env ?? process.env;
  const refusal = contractRefusal(env, opts.transport);
  if (refusal) throw new Error(refusal);
  const scrub = scrubber(env);
  const sent: Record<string, unknown>[] = [];
  const anthropic = opts.transport === "mock"
    ? new Anthropic({ apiKey: "mock", maxRetries: 0, fetch: mockAnthropicFetch(sent) })
    : new Anthropic({ apiKey: env.ANTHROPIC_API_KEY!, maxRetries: 1 });
  const key = opts.transport === "mock" ? "mock" : env.ANTHROPIC_API_KEY!;
  const results: ShapeResult[] = [];
  const run = async (shape: string, provider: ShapeResult["provider"], fn: () => Promise<string | void>) => {
    const t = Date.now();
    try {
      const note = await fn();
      results.push({ shape, provider, status: "PASS", detail: note ? scrub(note) : "accepted, parsed", ms: Date.now() - t });
    } catch (err) {
      results.push({ shape, provider, status: "FAIL", detail: scrub(err instanceof Error ? `${err.name}: ${err.message}` : String(err)), ms: Date.now() - t });
    }
  };

  // Record answers: one per mode, on the model the configuration picks for it.
  const permit = issueAiPermit("synthetic", false);
  for (const mode of AI_MODES) {
    const model = aiModel(mode === "KNOWLEDGE_QA" ? "knowledge_qa" : (mode.toLowerCase() as Parameters<typeof aiModel>[0]));
    await run(`record answer · ${mode} · ${model}`, "anthropic", async () => {
      const before = sent.length;
      const a = await claudeRecordAnswer(key, { model, client: anthropic }).answerFromRecord({ mode, audience: "STAFF", language: "en", question: SYNTHETIC.question, sources: SYNTHETIC.sources }, permit);
      if (opts.transport === "mock") { const p = requestShapeProblems(sent[before]); if (p.length) throw new Error(`shape: ${p.join("; ")}`); }
      return `${a.outcome}`;
    });
  }
  // Document helpers, on their configured models.
  const docs = new ClaudeDocumentClient(key, anthropic);
  const dp = issuePermit("synthetic", false);
  const helper = (name: string, fn: () => Promise<unknown>) => run(`document helper · ${name}`, "anthropic", async () => {
    const before = sent.length;
    await fn();
    if (opts.transport === "mock") for (const b of sent.slice(before)) { const p = requestShapeProblems(b); if (p.length) throw new Error(`shape: ${p.join("; ")}`); }
  });
  // The synthetic page is blank: "UNREADABLE" is the parsed answer the app gives it, so the shape was accepted.
  const blankOk = (p: Promise<unknown>) => p.catch((err) => { if (/UNREADABLE/.test(String(err))) return; throw err; });
  await helper("ocr", () => blankOk(claudeOcr(docs).ocrPage({ bytes: SYNTHETIC.png, contentType: "image/png" }, {}, dp)));
  await helper("ocr retry", () => blankOk(claudeOcr(docs).ocrPage({ bytes: SYNTHETIC.png, contentType: "image/png" }, { retry: true }, dp)));
  await helper("translation", () => claudeTranslation(docs).translate(SYNTHETIC.translateText, "en", "hi", {}, dp));
  await helper("extraction", () => claudeExtraction(docs).extract({ text: SYNTHETIC.extractText, layout: [], language: "en" }, dp));
  await helper("medicine tagging", () => claudeTagging(docs).tagMedicines(SYNTHETIC.tagText, dp));

  // Voyage: embeddings (both input types) and rerank.
  const voyageKey = opts.transport === "mock" ? "mock" : env.VOYAGE_API_KEY;
  const voyage = voyageKey ? voyageEmbeddings(voyageKey, opts.transport === "mock" ? { fetchImpl: mockVoyageFetch() } : {}) : null;
  for (const [shape, fn] of [
    ["embedding · document", async () => { const v = await voyage!.embed(SYNTHETIC.embedDocs, "document", permit); return `${v.length}×${v[0]?.length}`; }],
    ["embedding · query", async () => { const v = await voyage!.embed([SYNTHETIC.embedQuery], "query", permit); return `${v.length}×${v[0]?.length}`; }],
    ["rerank", async () => { const r = await voyage!.rerank!(SYNTHETIC.embedQuery, SYNTHETIC.embedDocs, permit); return `${r.length} scored`; }],
  ] as const) {
    if (!voyage) { results.push({ shape, provider: "voyage", status: "SKIPPED", detail: "pending: no VOYAGE_API_KEY", ms: 0 }); continue; }
    await run(shape, "voyage", fn);
  }
  return results;
}

export function contractReport(results: ShapeResult[], transport: Transport): string {
  const failed = results.filter((r) => r.status === "FAIL").length;
  return [
    `# Provider contract (${transport === "real" ? "real APIs" : "mock transport"})`, "",
    `- Date: ${new Date().toISOString()}`, `- Synthetic requests only; the real-data switch off`,
    `- Result: **${failed ? `${failed} FAILED` : "all passed"}** (${results.filter((r) => r.status === "PASS").length} passed, ${results.filter((r) => r.status === "SKIPPED").length} skipped)`, "",
    "| Shape | Provider | Result | Detail | ms |", "|---|---|---|---|---|",
    ...results.map((r) => `| ${r.shape} | ${r.provider} | ${r.status} | ${r.detail.replace(/\|/g, "/")} | ${r.ms} |`), "",
  ].join("\n");
}
