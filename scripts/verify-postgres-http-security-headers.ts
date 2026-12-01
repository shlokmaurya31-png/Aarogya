/**
 * RAG Phase 7 (app-wide) — security headers and a strict Content-Security-Policy on every route. Every page and API
 * route under src/app is requested (dynamic segments filled with placeholders) on the production build.
 *
 *   H1  every response: Strict-Transport-Security (two years, subdomains), X-Content-Type-Options nosniff,
 *       Referrer-Policy, Permissions-Policy (no camera, no geolocation), X-Frame-Options DENY
 *   H2  every page: a CSP with a fresh per-request nonce, 'strict-dynamic', no 'unsafe-inline' and no 'unsafe-eval' for
 *       scripts, frame-ancestors 'none', object-src 'none', base-uri 'self'; the nonce differs between two requests
 *   H3  every <script> in a page's HTML carries the request's nonce (nothing inline runs without it)
 *   H4  every API route: the lock-down policy (default-src 'none'; frame-ancestors 'none') and Cache-Control no-store
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { prisma } from "../src/lib/db";
import { startServer } from "./lib/appServer";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}

const APP = path.join(__dirname, "..", "src", "app");
function routes(dir = APP, prefix = ""): { pages: string[]; apis: string[] } {
  const out = { pages: [] as string[], apis: [] as string[] };
  for (const f of readdirSync(dir)) {
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) {
      if (f.startsWith("_") || f.startsWith("@")) continue;
      // Route groups "(x)" add no segment; dynamic "[x]", "[...x]" and "[[...x]]" get a placeholder.
      const seg = /^\(.*\)$/.test(f) ? "" : /^\[\[?\.\.\./.test(f) ? "/x/y" : /^\[.*\]$/.test(f) ? "/x" : `/${f}`;
      const sub = routes(p, prefix + seg);
      out.pages.push(...sub.pages); out.apis.push(...sub.apis);
    } else if (/^page\.(tsx|ts|jsx|js)$/.test(f)) out.pages.push(prefix || "/");
    else if (/^route\.(ts|js)$/.test(f)) (prefix.startsWith("/api") ? out.apis : out.pages).push(prefix || "/");
  }
  return out;
}

const BASE_HEADERS: [string, (v: string | null) => boolean][] = [
  ["strict-transport-security", (v) => !!v && /max-age=(\d+)/.test(v) && Number(v.match(/max-age=(\d+)/)![1]) >= 31_536_000 && /includeSubDomains/i.test(v)],
  ["x-content-type-options", (v) => v === "nosniff"],
  ["referrer-policy", (v) => !!v && /strict-origin|no-referrer/.test(v)],
  ["permissions-policy", (v) => !!v && /camera=\(\)/.test(v) && /geolocation=\(\)/.test(v)],
  ["x-frame-options", (v) => v === "DENY"],
];

async function main() {
  const { pages, apis } = routes();
  const { base, child } = await startServer();
  const missing: string[] = [], weakCsp: string[] = [], unnonced: string[] = [], apiBad: string[] = [];
  let checkedPages = 0, htmlPages = 0;
  const nonces = new Set<string>();
  try {
    for (const route of [...new Set(pages)]) {
      const r = await fetch(base + route, { redirect: "manual" });
      for (const [h, ok] of BASE_HEADERS) if (!ok(r.headers.get(h))) missing.push(`${route}: ${h}`);
      const csp = r.headers.get("content-security-policy") ?? "";
      const script = csp.split(";").map((d) => d.trim()).find((d) => d.startsWith("script-src")) ?? "";
      const nonce = script.match(/'nonce-([^']+)'/)?.[1];
      if (!nonce || !/'strict-dynamic'/.test(script) || /'unsafe-inline'|'unsafe-eval'/.test(script) || !/frame-ancestors 'none'/.test(csp) || !/object-src 'none'/.test(csp) || !/base-uri 'self'/.test(csp)) weakCsp.push(`${route} (${r.status})`);
      if (nonce) nonces.add(nonce);
      checkedPages += 1;
      if (r.status === 200 && (r.headers.get("content-type") ?? "").includes("text/html")) {
        htmlPages += 1;
        const html = await r.text();
        const tags = [...html.matchAll(/<script\b[^>]*>/gi)].map((m) => m[0]);
        const bad = tags.filter((t) => !t.includes(`nonce="${nonce}"`) && !/type="application\/(ld\+)?json"/.test(t));
        if (bad.length) unnonced.push(`${route}: ${bad.length} of ${tags.length}`);
      } else await r.arrayBuffer().catch(() => undefined);
    }
    for (const route of [...new Set(apis)]) {
      const r = await fetch(base + route, { redirect: "manual" });
      await r.arrayBuffer().catch(() => undefined);
      for (const [h, ok] of BASE_HEADERS) if (!ok(r.headers.get(h))) missing.push(`${route}: ${h}`);
      const csp = r.headers.get("content-security-policy") ?? "";
      if (!/default-src 'none'/.test(csp) || !/frame-ancestors 'none'/.test(csp) || !/no-store/.test(r.headers.get("cache-control") ?? "")) apiBad.push(`${route} (${r.status})`);
    }
  } finally { child.kill(); }
  report("H1: the security headers on every response", missing.length === 0, missing.length ? missing.slice(0, 8).join("; ") : `${checkedPages} pages, ${new Set(apis).size} API routes`);
  report("H2: every page: a nonce CSP ('strict-dynamic'; no 'unsafe-inline' or 'unsafe-eval' for scripts; frame-ancestors, object-src, base-uri), a fresh nonce per request",
    weakCsp.length === 0 && nonces.size === checkedPages, weakCsp.length ? weakCsp.slice(0, 8).join("; ") : `${nonces.size} distinct nonces over ${checkedPages} pages`);
  report("H3: every <script> in a page carries the request's nonce", unnonced.length === 0 && htmlPages > 0, unnonced.length ? unnonced.slice(0, 8).join("; ") : `${htmlPages} HTML pages`);
  report("H4: every API route: the lock-down policy and no-store", apiBad.length === 0, apiBad.length ? apiBad.slice(0, 8).join("; ") : `${new Set(apis).size} routes`);
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
