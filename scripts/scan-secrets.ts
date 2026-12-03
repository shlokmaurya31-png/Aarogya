/**
 * RAG Phase 7 (app-wide) — a secret scan of the repository and its whole history, as a CI step. Looks for provider keys
 * and tokens, private keys, and database URLs with a password for a non-local host. Prints the file (or commit), the
 * line number and the kind of secret only, never the secret itself. Local test credentials (aarogya:aarogya@localhost)
 * and documented placeholders are not secrets.
 *
 * Usage: npm run security:secrets  (tree and history)   |   tsx scripts/scan-secrets.ts --tree  (the working tree only)
 */
import { execFileSync, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");
const PATTERNS: [string, RegExp][] = [
  ["AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
  ["private key", /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/],
  ["Anthropic key", /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ["OpenAI-style key", /\bsk-(?:proj-)?[A-Za-z0-9]{32,}\b/],
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ["Slack token", /\bxox[baprs]-[A-Za-z0-9-]{10,}/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["Razorpay live key", /\brzp_live_[A-Za-z0-9]{10,}/],
  ["Stripe live key", /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}/],
  ["Supabase service JWT", /\beyJhbGciOi[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]*(?:c2VydmljZV9yb2xl|service_role)[A-Za-z0-9_-]*\.[A-Za-z0-9_-]{20,}/],
  ["database URL with a password (non-local host)", /\bpostgres(?:ql)?:\/\/[^:\s/@]+:[^@\s]{6,}@(?!(?:localhost|127\.0\.0\.1|\[::1\]|postgres|db)(?:[:/"'\s]|$))[A-Za-z0-9.-]+/],
];
// Placeholders and fixtures: documented examples, test-only values, and this scanner's own patterns.
const ALLOW = [/your[-_]?(key|token|secret)/i,
  // A test's fake key, marked as such in the value itself (the harness's scrub test, as it first appeared in history).
  /NOT-A-REAL-KEY/,
  // A host under the reserved .invalid top-level domain (RFC 2606: it can never resolve), as test inputs use: no URL
  // there can be a working credential.
  /@[a-z0-9.-]+\.invalid(?::\d+)?\//i, /:<[A-Za-z0-9_-]+>@/, /<[A-Z_]+>/, /x{6,}/i, /\*\*\*/,
  // A PEM header with a tiny inline body (a test input proving PEM material is refused), never a real key.
  /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:\\n|\s)*[A-Za-z0-9+/=]{0,63}(?:\\n|\s)*-----END [A-Z ]*PRIVATE KEY-----/];

/** The scanner and its own test (fake secrets built at runtime to prove it finds them). */
const SELF = ["scripts/scan-secrets.ts", "scripts/lib/scanSecrets.test.ts"];
type Hit = { where: string; kind: string };
/** The kinds of secret on one line (none for a placeholder or a test input). */
export function secretKinds(line: string): string[] {
  return ALLOW.some((a) => a.test(line)) ? [] : PATTERNS.filter(([, re]) => re.test(line)).map(([kind]) => kind);
}
function scanLine(line: string, where: string, hits: Hit[]) {
  for (const kind of secretKinds(line)) hits.push({ where, kind });
}

async function scanHistory(hits: Hit[]) {
  const git = spawn("git", ["log", "--all", "-p", "--no-color", "--unified=0", "--format=COMMIT %h"], { cwd: ROOT });
  let commit = "", file = "";
  for await (const line of createInterface({ input: git.stdout, crlfDelay: Infinity })) {
    if (line.startsWith("COMMIT ")) { commit = line.slice(7); continue; }
    if (line.startsWith("+++ b/")) { file = line.slice(6); continue; }
    if (line.startsWith("+") && !line.startsWith("+++") && !SELF.includes(file)) scanLine(line.slice(1), `${commit}:${file}`, hits);
  }
}

async function main() {
  const hits: Hit[] = [];
  const files = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter((f) => f && !/\.(png|jpe?g|gif|webp|ico|pdf|woff2?|ttf|zip|gz|lock)$/i.test(f) && f !== "package-lock.json" && !SELF.includes(f));
  const { readFileSync } = await import("node:fs");
  for (const f of files) {
    let text: string;
    try { text = readFileSync(path.join(ROOT, f), "utf8"); } catch { continue; }
    text.split("\n").forEach((line, i) => scanLine(line, `${f}:${i + 1}`, hits));
  }
  const tree = hits.length;
  if (!process.argv.includes("--tree")) await scanHistory(hits);
  const uniq = [...new Map(hits.map((h) => [`${h.where}|${h.kind}`, h])).values()];
  console.log(`secret scan: ${files.length} files${process.argv.includes("--tree") ? "" : " and the whole history"}; ${tree} in the tree, ${uniq.length - tree < 0 ? 0 : uniq.length - tree} more in the history`);
  if (uniq.length) { for (const h of uniq.slice(0, 50)) console.error(`FAIL — ${h.kind} at ${h.where}`); process.exit(1); }
  console.log("PASS — no secret in the repository or its history");
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
