/**
 * RAG Phase 8a — the OWASP ZAP baseline scan (docs/SECURITY_TESTING.md).
 *
 * Starts the built app (`next start`, production mode) against a LOCAL seeded database, runs ZAP's baseline scan
 * (the official image, passive rules only: it spiders and reads responses, it never attacks) against it, and checks
 * every alert against security/zap-triage.json (keyed "<rule>:<alert name>": one rule can raise several alerts): each must
 * be triaged there as ACCEPTED or FALSE_POSITIVE with a reason. An untriaged alert at Low or above fails the run, and so
 * does one triaged FIXED (a regression); Informational alerts are listed.
 *
 *   npm run zap:baseline                 (after npm run build; DATABASE_URL must be on localhost and seeded)
 *   npm run zap:baseline -- --build      (build first)
 *
 * Reports: .zap-report/report.html, report.json, triage.md. In CI: the "ZAP baseline" job.
 */
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { localTestKeys } from "../src/lib/auth/mfaKeys";

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, ".zap-report");
// Pinned to a digest (security wave 1); Dependabot does not watch this one: refresh it deliberately.
const IMAGE = "ghcr.io/zaproxy/zaproxy:stable@sha256:d0fa70b1d435b883ed66ab97f8b50a5406dc75e9fbaeef80a8884293c8f9437c";
const NEXT = path.join(ROOT, "node_modules", ".bin", "next");
const RISK = ["Informational", "Low", "Medium", "High"];
type Triage = Record<string, { name: string; decision: "FIXED" | "ACCEPTED" | "FALSE_POSITIVE"; reason: string }>;

const freePort = () => new Promise<number>((resolve) => { const s = net.createServer(); s.listen(0, () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); }); });

async function main() {
  for (const k of ["DATABASE_URL", "DIRECT_URL"]) {
    const v = process.env[k];
    if (!v || !["localhost", "127.0.0.1"].includes(new URL(v).hostname)) throw new Error(`${k} must point at a local database (the scan runs only against this machine).`);
  }
  mkdirSync(OUT, { recursive: true });
  // ZAP's container runs as its own non-root user: it must be able to write its report here (CI runners own the folder).
  chmodSync(OUT, 0o777);
  if (process.argv.includes("--build") || !existsSync(path.join(ROOT, ".next", "BUILD_ID"))) {
    const b = spawnSync(NEXT, ["build"], { cwd: ROOT, stdio: "inherit" });
    if (b.status !== 0) throw new Error("next build failed");
  }
  const port = await freePort();
  const app = spawn(NEXT, ["start", "-p", String(port), "-H", "0.0.0.0"], { cwd: ROOT, env: { ...process.env, ...localTestKeys(), TRUSTED_PROXY_HOPS: "1", NODE_ENV: "production", EMAIL_PROVIDER: "" }, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  app.stdout!.on("data", (d) => (log += d)); app.stderr!.on("data", (d) => (log += d));
  try {
    for (let i = 0; ; i++) {
      if (app.exitCode !== null) throw new Error(`next start exited:\n${log.slice(-1500)}`);
      try { await fetch(`http://127.0.0.1:${port}/`); break; } catch { if (i > 120) throw new Error("the app did not start"); await new Promise((r) => setTimeout(r, 500)); }
    }
    // The baseline: spider for 2 minutes from the public pages and the sign-in pages; passive rules only.
    const target = `http://host.docker.internal:${port}`;
    const t0 = Date.now();
    const z = spawnSync("docker", ["run", "--rm", "--add-host=host.docker.internal:host-gateway", "-v", `${OUT}:/zap/wrk:rw`, "-t", IMAGE,
      "zap-baseline.py", "-t", target, "-m", "2", "-J", "report.json", "-r", "report.html", "-I"], { cwd: ROOT, encoding: "utf8", timeout: 1_200_000 });
    const minutes = ((Date.now() - t0) / 60_000).toFixed(1);
    if (!existsSync(path.join(OUT, "report.json"))) throw new Error(`ZAP produced no report (exit ${z.status}${z.error ? `, ${z.error.message}` : ""}):\n${(z.stdout + z.stderr).slice(-2000)}`);
    const report = JSON.parse(readFileSync(path.join(OUT, "report.json"), "utf8")) as { site: { alerts: { pluginid: string; name: string; riskcode: string; count: string; instances: { uri: string }[] }[] }[] };
    const alerts = report.site.flatMap((s) => s.alerts);
    const triage = JSON.parse(readFileSync(path.join(ROOT, "security", "zap-triage.json"), "utf8")) as { alerts: Triage };
    const rows: string[] = [];
    const seen = new Set<string>();
    let untriaged = 0;
    for (const a of alerts.sort((x, y) => Number(y.riskcode) - Number(x.riskcode))) {
      const t = triage.alerts[`${a.pluginid}:${a.name}`];
      const risk = RISK[Number(a.riskcode)] ?? a.riskcode;
      const regressed = t?.decision === "FIXED";
      if ((!t && Number(a.riskcode) >= 1) || regressed) untriaged += 1;
      rows.push(`| ${a.pluginid} | ${a.name} | ${risk} | ${a.count} | ${regressed ? "**REGRESSED (was fixed)**" : t ? t.decision : Number(a.riskcode) >= 1 ? "**UNTRIAGED**" : "listed (informational)"} | ${t?.reason ?? ""} |`);
      seen.add(`${a.pluginid}:${a.name}`);
    }
    for (const [k, t] of Object.entries(triage.alerts)) if (t.decision === "FIXED" && !seen.has(k)) rows.push(`| ${k.split(":")[0]} | ${t.name} | — | 0 | FIXED (not raised) | ${t.reason} |`);
    const urls = new Set(alerts.flatMap((a) => a.instances.map((i) => i.uri.replace(/^https?:\/\/[^/]+/, "")))).size;
    const md = ["# OWASP ZAP baseline", "", `- Date: ${new Date().toISOString()}`, `- Target: the production build on this machine (synthetic data); ${minutes} min; passive scan only`,
      `- Alerts: ${alerts.length} kinds (${["High", "Medium", "Low", "Informational"].map((r) => `${alerts.filter((a) => RISK[Number(a.riskcode)] === r).length} ${r}`).join(", ")}) across ${urls} URLs`,
      `- Result: **${untriaged ? `${untriaged} untriaged at Low or above, or regressed` : "every alert triaged; nothing fixed has come back"}**`, "",
      "| Rule | Alert | Risk | Instances | Decision | Reason |", "|---|---|---|---|---|---|", ...rows, ""];
    writeFileSync(path.join(OUT, "triage.md"), md.join("\n"));
    console.log(md.join("\n"));
    if (untriaged) process.exitCode = 1;
  } finally {
    app.kill("SIGTERM");
  }
}

main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
