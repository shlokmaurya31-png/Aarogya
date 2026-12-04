/**
 * RAG Phase 6a — every AI response path, enumerated (the "AI never writes"
 * gate: scripts/verify-postgres-ai-never-writes.ts, and its static check
 * src/lib/rag/aiNeverWrites.test.ts). A route under src/app/api/ai, or
 * /api/chat, that is not listed here fails the static check until it is
 * reviewed, listed and exercised by the gate.
 *
 * The rule: no AI answer writes to the record. No order, note, prescription,
 * dose, status or other clinical change comes from an answer; the only rows an
 * AI request may write are its own accounting and logs (ALLOWED_AI_WRITES).
 */
export const AI_RESPONSE_ROUTES = [
  { path: "src/app/api/ai/ask/route.ts", url: "/api/ai/ask", methods: ["POST"] },
  { path: "src/app/api/ai/knowledge/ask/route.ts", url: "/api/ai/knowledge/ask", methods: ["POST"] },
  { path: "src/app/api/ai/ops/ask/route.ts", url: "/api/ai/ops/ask", methods: ["POST"] },
  { path: "src/app/api/ai/sources/[id]/route.ts", url: "/api/ai/sources/:id", methods: ["GET"] },
  { path: "src/app/api/ai/me/route.ts", url: "/api/ai/me", methods: ["GET"] },
  { path: "src/app/api/ai/usage/route.ts", url: "/api/ai/usage", methods: ["GET"] },
  { path: "src/app/api/ai/interactions/route.ts", url: "/api/ai/interactions", methods: ["GET"] },
  { path: "src/app/api/ai/interactions/report/route.ts", url: "/api/ai/interactions/report", methods: ["GET"] },
  { path: "src/app/api/ai/interactions/[id]/text/route.ts", url: "/api/ai/interactions/:id/text", methods: ["POST"] },
  { path: "src/app/api/chat/route.ts", url: "/api/chat", methods: ["POST"] },
] as const;

/**
 * The tables an AI request may write, each with why. Everything else in the
 * database must be unchanged by every AI response path.
 */
export const ALLOWED_AI_WRITES: Record<string, string> = {
  AiInteraction: "the request's metadata and accounting (and its encrypted text where retention allows)",
  AiInteractionSource: "what an answer rested on: ids, ranks, no text",
  AiRetrievalCache: "the knowledge retrieval cache (ids and scores, ten minutes)",
  AiEmbeddingCache: "the knowledge query-embedding cache (by content hash)",
  AiTextReadLog: "who read a stored AI question or answer (the safety review's own audit)",
  PersonAccessLogEntry: "the person's access log: a staff member's AI read of their record is shown to them",
  DomainEventOutbox: "only the AI's own events (token budget alerts, access-log events); checked by type",
  Notification: "the facility token budget alert to its administrators",
  RateLimitBucket: "security wave 1: the request's rate-limit counter (a hashed key and a count; shared by every server)",
  RecordAccessLog: "security wave 1: a staff member's AI answer drawn from a record is logged as an access to it (append-only)",
};
