import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/** RAG Phase 7 (app-wide): every AI route and every sign-in or account-creation route is rate-limited at its door. */
const API = path.resolve(__dirname, "..", "..", "app", "api");
function routes(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) { const p = path.join(dir, f); if (statSync(p).isDirectory()) routes(p, out); else if (f === "route.ts") out.push(p); }
  return out;
}
const rel = (f: string) => path.relative(API, f).split(path.sep).join("/");
const SIGN_IN = ["scholar-auth/login/route.ts", "scholar-auth/password/forgot/route.ts", "scholar-auth/password/reset/route.ts", "scholar-auth/password/change/route.ts", "admin-auth/route.ts", "student/register/route.ts", "patient/register/route.ts"];

describe("rate limits at the door", () => {
  const all = routes(API);
  const targets = [...all.filter((f) => rel(f).startsWith("ai/") || rel(f) === "chat/route.ts"), ...all.filter((f) => SIGN_IN.includes(rel(f)))];
  it("finds the AI and sign-in routes", () => expect(targets.length).toBeGreaterThanOrEqual(15));
  it("every one calls a rate limiter before its work", () => {
    const missing = targets.filter((f) => !/\blimitRoute\(|\brateLimit\(/.test(readFileSync(f, "utf8"))).map(rel);
    expect(missing).toEqual([]);
  });
});
