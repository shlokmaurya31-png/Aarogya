/**
 * Security wave 2 — outbound requests can't be pointed inside. Internal-address attempts against the real ABDM transport
 * (the configurable interoperability base URL), the interoperability control plane, and the outbound helper itself.
 *
 *   O1  ABDM calls with a base URL that is internal (metadata, loopback, private, link-local, IPv6 loopback, a mapped
 *       IPv4, localhost, an internal name), not https, or off the allow-list (incl. a suffix trick) are refused before
 *       anything is sent: the transport's fetch is never called
 *   O2  an allow-listed name whose DNS answers include an internal address is refused (DNS rebinding to the inside)
 *   O3  a redirect is never followed, even to an allow-listed host; the request is sent with redirect "manual"
 *   O4  the control plane refuses to save such a base URL (SANDBOX and PRODUCTION)
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const INTERNAL = [
  "https://169.254.169.254/latest/meta-data/", "https://127.0.0.1/", "https://10.0.0.5/", "https://192.168.1.10/", "https://172.16.0.1/",
  "https://100.64.0.1/", "https://[::1]/", "https://[::ffff:169.254.169.254]/", "https://localhost/", "https://metadata.google.internal/",
  "http://dev.abdm.gov.in/", "https://attacker.example/", "https://dev.abdm.gov.in.attacker.example/",
];

async function main() {
  const { abdmRequest } = await import("../src/lib/hospital/interoperability/abdm/transport");
  const config = (baseUrl: string) => ({ environment: "SANDBOX", baseUrl, cmId: "sbx", abhaSuffix: "sbx", clientId: "x", clientSecret: "y", callbackBaseUrl: null, callbackToken: null, requestTimeoutMs: 5_000,
    certificates: { clientCertPath: null, clientKeyPath: null, caBundlePath: null }, configured: true, callbacksConfigured: false, missing: [], warnings: [] }) as never;

  // ── O1 ──
  let sent = 0;
  const spy = (async () => { sent += 1; return new Response("{}", { status: 200 }); }) as never;
  const o1: string[] = [];
  for (const base of INTERNAL) {
    const r = await abdmRequest({ config: config(base), path: "/v0.5/heartbeat", method: "GET", operation: "gate.heartbeat", fetchImpl: spy }).then(() => "SENT", (e: { kind?: string }) => e?.kind ?? "ERR");
    if (r === "SENT") o1.push(base);
  }
  report("O1: an internal, non-https or unlisted ABDM base URL is refused before anything is sent", o1.length === 0 && sent === 0, o1.length ? `sent to ${o1.join(", ")}` : `${INTERNAL.length} refused, fetch called ${sent}`);

  // ── O2 / O3 ── the helper (the one way out)
  let helper: typeof import("../src/lib/net/outbound") | null = null;
  try { helper = await import("../src/lib/net/outbound"); } catch { helper = null; }
  if (!helper) {
    report("O2: DNS answers inside are refused", false, "no outbound helper");
    report("O3: redirects are never followed", false, "no outbound helper");
  } else {
    const refused = (p: Promise<unknown>) => p.then(() => "OK", (e: { code?: string }) => e?.code ?? "ERR");
    const rebind = await refused(helper.checkOutboundUrl("ABDM", "https://dev.abdm.gov.in/", { resolve: true, lookup: async () => [{ address: "93.184.216.34" }, { address: "169.254.169.254" }] }));
    const fine = await refused(helper.checkOutboundUrl("ABDM", "https://dev.abdm.gov.in/", { resolve: true, lookup: async () => [{ address: "93.184.216.34" }] }));
    report("O2: an allow-listed name resolving to an internal address is refused; a public answer is allowed", rebind === "INTERNAL_ADDRESS" && fine === "OK", `rebind ${rebind}, public ${fine}`);
    let mode: RequestRedirect | undefined;
    const redirecting = (async (_u: string, i: RequestInit) => { mode = i.redirect; return new Response(null, { status: 301, headers: { location: "https://dev.abdm.gov.in/elsewhere" } }); }) as never;
    const r = await refused(helper.outboundFetch("ABDM", "https://dev.abdm.gov.in/x", {}, { fetchImpl: redirecting }));
    report("O3: a redirect (even to an allow-listed host) is refused, and requests go out with redirect \"manual\"", r === "REDIRECT" && mode === "manual", `${r}, redirect ${mode}`);
  }

  // ── O4 ──
  const { validateConfiguration } = await import("../src/lib/hospital/interoperability/controlPlane/configuration");
  const o4: string[] = [];
  for (const environment of ["SANDBOX", "PRODUCTION"]) for (const base of ["https://169.254.169.254/", "https://127.0.0.1/", "https://[::1]/", "https://localhost/", "https://metadata.google.internal/", "https://10.0.0.5/"]) {
    const v = validateConfiguration({ system: "ABDM", environment, baseUrl: base, clientIdEnvVar: "ABDM_CLIENT_ID" });
    if (v.valid) o4.push(`${environment} ${base}`);
  }
  report("O4: the control plane refuses to save an internal base URL", o4.length === 0, o4.join(", ") || "all refused");

  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
