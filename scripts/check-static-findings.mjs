#!/usr/bin/env node
// Security wave 2 — the static-analysis gate (CI job "Static analysis"). Reads the JSON reports of gitleaks (full history),
// semgrep and osv-scanner, and fails on any HIGH finding not waived in security/static-waivers.json (each waiver has a
// reason, an owner and a review date), and on any waiver past its review date. High: every gitleaks finding (a possible
// secret), a semgrep ERROR, an osv advisory with a CVSS score of 7.0 or more (or no score). Plain Node: nothing to install.
// Usage: node scripts/check-static-findings.mjs <gitleaks.json> <semgrep.json> <osv.json>
import { readFileSync } from "node:fs";

const [gPath, sPath, oPath] = process.argv.slice(2);
const read = (p, fallback) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return fallback; } };
const waivers = JSON.parse(readFileSync(new URL("../security/static-waivers.json", import.meta.url), "utf8"));
const today = new Date().toISOString().slice(0, 10);
const problems = [];

for (const w of [...waivers.gitleaks, ...waivers.semgrep, ...waivers.osv]) {
  if (!w.reason || !w.owner || !w.reviewBy) problems.push(`waiver without reason, owner or review date: ${JSON.stringify(w).slice(0, 120)}`);
  else if (w.reviewBy < today) problems.push(`waiver past its review date (${w.reviewBy}): ${w.fingerprint ?? w.rule ?? `${w.package} ${w.id}`}`);
}

const gitleaks = read(gPath, null);
if (!Array.isArray(gitleaks)) problems.push("gitleaks report missing or unreadable");
else for (const f of gitleaks) if (!waivers.gitleaks.some((w) => w.fingerprint === f.Fingerprint)) problems.push(`gitleaks: ${f.RuleID} in ${f.File}:${f.StartLine} (commit ${String(f.Commit).slice(0, 8)})`);

const semgrep = read(sPath, null);
if (!semgrep || !Array.isArray(semgrep.results)) problems.push("semgrep report missing or unreadable");
else for (const r of semgrep.results) {
  if (r.extra?.severity !== "ERROR") continue;
  if (!waivers.semgrep.some((w) => w.rule === r.check_id && w.path === r.path)) problems.push(`semgrep: ${r.check_id} in ${r.path}:${r.start?.line}`);
}

const osv = read(oPath, null);
if (!osv || !Array.isArray(osv.results)) problems.push("osv-scanner report missing or unreadable");
else for (const res of osv.results) for (const p of res.packages ?? []) for (const v of p.vulnerabilities ?? []) {
  const g = (p.groups ?? []).find((x) => (x.ids ?? []).includes(v.id));
  const score = Number(g?.max_severity);
  const high = !Number.isFinite(score) || score >= 7;
  if (high && !waivers.osv.some((w) => w.package === p.package.name && w.id === v.id)) problems.push(`osv: ${p.package.name}@${p.package.version} ${v.id} (${g?.max_severity ?? "no score"})`);
}

if (problems.length) { console.error(`Static analysis: ${problems.length} problem(s):\n- ${problems.join("\n- ")}`); process.exit(1); }
console.log(`Static analysis: no unwaived high finding (gitleaks ${gitleaks.length}, semgrep ${semgrep.results.length}, osv packages ${osv.results.reduce((a, r) => a + (r.packages ?? []).length, 0)}); ${waivers.gitleaks.length + waivers.semgrep.length + waivers.osv.length} waivers in date.`);
