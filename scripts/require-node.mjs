#!/usr/bin/env node
/**
 * The check scripts (test, lint, build, verify:all, e2e) run on the Node major in .nvmrc only: the one CI and Vercel
 * use. Another major can pass locally and fail there, or the reverse, so it is refused with a message saying what to do.
 *
 *   node scripts/require-node.mjs && vitest run
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The major version named in .nvmrc ("24", "v24", "24.11.0" all give 24). */
export function requiredMajor(nvmrc) {
  const m = String(nvmrc).trim().match(/^v?(\d+)/);
  if (!m) throw new Error(`.nvmrc should name a Node major version, e.g. "24"; it holds ${JSON.stringify(String(nvmrc).trim())}.`);
  return Number(m[1]);
}

/** null when `version` (process.version) is on the required major; otherwise the message to print. */
export function nodeVersionProblem(version, required) {
  const major = Number(String(version).replace(/^v/, "").split(".")[0]);
  if (major === required) return null;
  return [
    `Aarogya's checks run on Node ${required} only (CI and Vercel use Node ${required}); this is Node ${version}.`,
    `Switch first, then run the command again:`,
    `  nvm use            (reads .nvmrc), or`,
    `  export PATH="/opt/homebrew/opt/node@${required}/bin:$PATH"   (Homebrew's node@${required})`,
  ].join("\n");
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const problem = nodeVersionProblem(process.version, requiredMajor(readFileSync(join(root, ".nvmrc"), "utf8")));
  if (problem) {
    console.error(problem);
    process.exit(1);
  }
}
