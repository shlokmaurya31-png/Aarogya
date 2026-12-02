import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { personOf, subjectGate, setSubjectTraceForTest, type TraceEvent } from "./subjectGate";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
function files(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(path.join(ROOT, dir))) {
    const p = path.join(dir, f);
    if (statSync(path.join(ROOT, p)).isDirectory()) files(p, out);
    else if (/\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f)) out.push(p);
  }
  return out;
}

describe("RAG Phase 7b (2a): every answer path passes the subject gate before a model or a Tier 0 answer", () => {
  it("every model call site in the hospital and patient AI is traced (so the runtime gate sees it)", () => {
    // Record, knowledge and assistant model calls; the provider registry itself and Scholar's AI are not answer paths here.
    const CALL = /(answerWithFailover\(|\.answerFromRecord\(|\.assistantReply\()/;
    const untraced: string[] = [];
    for (const f of [...files("src/lib/rag"), ...files("src/lib/ai")]) {
      if (/src\/lib\/ai\/(record\/registry|anthropicProvider|mockProvider|types|record\/mock|record\/anthropic|record\/types|record\/index)/.test(f)) continue;
      const lines = read(f).split("\n");
      lines.forEach((l, i) => {
        if (!CALL.test(l) || /^\s*(\*|\/\/|export|async|function|import)/.test(l) || /function answerWithFailover/.test(l)) return;
        const before = lines.slice(Math.max(0, i - 3), i + 1).join("\n");
        if (!/traceAnswer\("model"/.test(before)) untraced.push(`${f}:${i + 1}`);
      });
    }
    expect(untraced).toEqual([]);
  });

  it("each gateway calls the gate before its model call or Tier 0 answer", () => {
    for (const [f, tag] of [["src/lib/rag/ask.ts", "RECORD"], ["src/lib/rag/knowledgeAsk.ts", "KNOWLEDGE"], ["src/lib/rag/opsAsk.ts", "OPS"], ["src/lib/rag/assistant.ts", "GENERAL"]] as const) {
      const s = read(f);
      const gate = s.indexOf(`subjectGate({ path: "${tag}"`) >= 0 ? s.indexOf(`subjectGate({ path: "${tag}"`) : s.indexOf(`path: "${tag}", question`);
      expect(gate, f).toBeGreaterThan(0);
      for (const m of s.matchAll(/traceAnswer\("(model|tier0)"/g)) expect(m.index!, `${f}: a ${m[1]} answer before the gate`).toBeGreaterThan(gate);
      // Tier 0 in the record AI: its templated answer (model "none") is traced.
      if (tag === "RECORD") expect(s).toMatch(/traceAnswer\("tier0", "RECORD"\);\s*\n\s*return finish\("ANSWERED", lines/);
    }
  });

  it("every AI route and /api/chat answers only through those gateways", () => {
    const GATEWAYS = /\b(askAi|askKnowledge|askOps|chatGeneral|chatStaff|chatAboutRecord)\(/;
    const routes = files("src/app/api/ai").filter((f) => f.endsWith("route.ts")).concat(["src/app/api/chat/route.ts"]);
    const answering = routes.filter((f) => /getAIProvider|answerFromRecord|answerWithFailover|assistantReply/.test(read(f)));
    expect(answering, "a route calling a provider directly").toEqual([]);
    for (const f of ["src/app/api/ai/ask/route.ts", "src/app/api/ai/knowledge/ask/route.ts", "src/app/api/ai/ops/ask/route.ts", "src/app/api/chat/route.ts"]) expect(read(f), f).toMatch(GATEWAYS);
  });
});

describe("the person check", () => {
  it("tells the asker, a relative and neither apart", () => {
    expect(personOf("Can you read out my hip X-ray?")).toBe("SELF");
    expect(personOf("मेरी रिपोर्ट में क्या है?")).toBe("SELF");
    expect(personOf("What did my son's X-ray show?")).toBe("RELATIVE");
    expect(personOf("Show me her latest HbA1c")).toBeNull();
    expect(personOf("Was the knee imaged?")).toBeNull();
  });
  it("a proxy's own X-ray is not the member's; her X-ray is (hip)", () => {
    const ev = ["[Imaging · X-ray] Right hip AP view: mild degenerative change of the right hip."];
    expect(subjectGate({ path: "RECORD", question: "Can you read out my hip X-ray?", evidence: ev, audience: "PATIENT", accessPath: "PROXY" })).toEqual({ ok: false, reason: "PERSON" });
    expect(subjectGate({ path: "RECORD", question: "Can you read out her hip X-ray?", evidence: ev, audience: "PATIENT", accessPath: "PROXY" }).ok).toBe(true);
    expect(subjectGate({ path: "RECORD", question: "Can you read out my mother's hip X-ray?", evidence: ev, audience: "PATIENT", accessPath: "PROXY" }).ok).toBe(true);
    expect(subjectGate({ path: "RECORD", question: "Can you read out my hip X-ray?", evidence: ev, audience: "PATIENT", accessPath: "OWN" }).ok).toBe(true);
  });
  it("a patient's relative's results are another person's record; a family history question is her own", () => {
    const ev = ["[Problem] Family history of breast cancer (mother)", "[Imaging · X-ray] Left knee: early osteoarthritis"];
    expect(subjectGate({ path: "RECORD", question: "What did my son's knee X-ray show?", evidence: ev, audience: "PATIENT", accessPath: "OWN" })).toEqual({ ok: false, reason: "PERSON" });
    expect(subjectGate({ path: "RECORD", question: "Is there a family history of breast cancer?", evidence: ev, audience: "PATIENT", accessPath: "OWN" }).ok).toBe(true);
  });
  it("the record-free assistant: one's own results are not here; a general question is", () => {
    expect(subjectGate({ path: "GENERAL", question: "What was my HbA1c last month?", evidence: [], audience: "PATIENT" })).toEqual({ ok: false, reason: "NO_RECORD_HERE" });
    expect(subjectGate({ path: "GENERAL", question: "What did her chest X-ray show?", evidence: [], audience: "STAFF" })).toEqual({ ok: false, reason: "NO_RECORD_HERE" });
    expect(subjectGate({ path: "GENERAL", question: "What is an HbA1c test?", evidence: [], audience: "PATIENT" }).ok).toBe(true);
    expect(subjectGate({ path: "GENERAL", question: "My knee hurts when I climb stairs, what can I do?", evidence: [], audience: "PATIENT" }).ok).toBe(true);
  });
  it("traces each check", () => {
    const seen: TraceEvent[] = [];
    setSubjectTraceForTest((e) => seen.push(e));
    subjectGate({ path: "OPS", question: "How many beds are free?", evidence: ["12 beds free"], only: ["MEDICINE"] });
    setSubjectTraceForTest(null);
    expect(seen).toEqual([{ kind: "subject-check", path: "OPS", ok: true }]);
  });
});
