import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AI_RESPONSE_ROUTES, ALLOWED_AI_WRITES } from "./aiRoutes";

/**
 * RAG Phase 6a — the AI never writes to the record: the static half (the
 * database half is scripts/verify-postgres-ai-never-writes.ts, which calls
 * every route below over HTTP and fingerprints every table).
 *
 *   1  every AI route on disk (src/app/api/ai/**, /api/chat) is enumerated,
 *      with the methods it exports, and the gate exercises each one
 *   2  the AI gateways' own code writes only the allowed AI tables
 *   3  the AI panels call only the AI routes (and read the encounter list);
 *      they have no control that writes anything else
 *   4  an answer's shape has no action in it
 */
const ROOT = path.resolve(__dirname, "..", "..", "..");
const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join("/");
function files(dir: string, re: RegExp): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? files(p, re) : re.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
  });
}
const camel = (model: string) => model[0].toLowerCase() + model.slice(1);

/** The modules that answer an AI request (and what they call to log it). */
const GATEWAY_MODULES = [
  "src/lib/rag/ask.ts", "src/lib/rag/knowledgeAsk.ts", "src/lib/rag/opsAsk.ts", "src/lib/rag/assistant.ts", "src/lib/rag/sourceOpen.ts",
  "src/lib/rag/retrieve.ts", "src/lib/rag/readers.ts", "src/lib/rag/search.ts", "src/lib/rag/knowledgeSearch.ts", "src/lib/rag/interactions.ts",
  "src/lib/rag/tokenBudget.ts", "src/lib/rag/personTokenBudget.ts", "src/lib/rag/retrievalCache.ts", "src/lib/rag/embedCache.ts", "src/lib/rag/usage.ts",
  "src/lib/rag/context.ts", "src/lib/rag/prepare.ts", "src/lib/rag/validate.ts", "src/lib/rag/abstain.ts", "src/lib/rag/router.ts", "src/lib/rag/access.ts",
];

describe("the AI never writes to the record", () => {
  it("1: every AI route on disk is enumerated, with its methods, and the gate exercises it", () => {
    const onDisk = [...files(path.join(ROOT, "src", "app", "api", "ai"), /^route\.ts$/), path.join(ROOT, "src", "app", "api", "chat", "route.ts")].map(rel).sort();
    expect(AI_RESPONSE_ROUTES.map((r) => r.path).slice().sort()).toEqual(onDisk);
    for (const r of AI_RESPONSE_ROUTES) {
      const src = readFileSync(path.join(ROOT, r.path), "utf8");
      const methods = [...src.matchAll(/export\s+(?:async\s+function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1]).sort();
      expect(methods, r.path).toEqual([...r.methods].sort());
    }
    const gate = readFileSync(path.join(ROOT, "scripts", "verify-postgres-ai-never-writes.ts"), "utf8");
    for (const r of AI_RESPONSE_ROUTES) expect(gate.includes(`"${r.url}"`), `the gate exercises ${r.url}`).toBe(true);
  });

  it("2: the AI gateways' own code writes only the allowed AI tables", () => {
    const allowed = new Set(Object.keys(ALLOWED_AI_WRITES).flatMap((m) => [m, camel(m)]));
    const bad: string[] = [];
    for (const f of GATEWAY_MODULES) {
      const src = readFileSync(path.join(ROOT, f), "utf8");
      for (const m of src.matchAll(/\b(?:prisma|tx|db)\.(\w+)\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(/g)) if (!allowed.has(m[1])) bad.push(`${f}: ${m[1]}.${m[2]}`);
      for (const m of src.matchAll(/(INSERT INTO|UPDATE|DELETE FROM)\s+"(\w+)"/g)) if (!allowed.has(m[2])) bad.push(`${f}: ${m[1]} ${m[2]}`);
    }
    expect(bad).toEqual([]);
  });

  it("3: the AI panels call only the AI routes (and read the encounter list); no other request, no other method", () => {
    const bad: string[] = [];
    for (const f of files(path.join(ROOT, "src", "components", "ai"), /\.tsx$/)) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/fetch\(\s*([`"'])([^`"']*)/g)) {
        const url = m[2];
        if (!/^\/api\/(ai\/|chat$)/.test(url) && url !== "/api/hospital/encounters") bad.push(`${rel(f)}: ${url}`);
      }
      for (const m of src.matchAll(/method:\s*["'](\w+)["']/g)) if (m[1] !== "POST" && m[1] !== "GET") bad.push(`${rel(f)}: method ${m[1]}`);
      // A POST goes only to an asking route.
      for (const m of src.matchAll(/fetch\(\s*([`"'])([^`"']*)\1\s*,\s*\{\s*method:\s*["']POST["']/g)) if (!/^\/api\/(ai\/(ask|knowledge\/ask|ops\/ask)|chat)$/.test(m[2])) bad.push(`${rel(f)}: POST ${m[2]}`);
    }
    expect(bad).toEqual([]);
  });

  it("4: an answer's shape carries no action (only meta, sentences, citations, outcome, trace, searched)", () => {
    const src = readFileSync(path.join(ROOT, "src", "lib", "rag", "ask.ts"), "utf8");
    const shape = /export interface AskResult \{([^}]*)\}/.exec(src)?.[1] ?? "";
    const keys = [...shape.matchAll(/(\w+)\??:/g)].map((m) => m[1]).sort();
    expect(keys).toEqual(["citations", "meta", "outcome", "searched", "sentences", "trace"]);
  });
});
