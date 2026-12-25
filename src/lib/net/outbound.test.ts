import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkOutboundUrl, isInternalAddress, outboundFetch, OutboundRefused } from "./outbound";

const ROOT = path.resolve(__dirname, "..", "..", "..");
function files(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(path.join(ROOT, dir))) {
    const p = path.join(dir, f);
    if (statSync(path.join(ROOT, p)).isDirectory()) files(p, out);
    else if (/\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f)) out.push(p);
  }
  return out;
}
const code = (e: unknown) => (e instanceof OutboundRefused ? e.code : "OK");
const refused = (p: Promise<unknown>) => p.then(() => "OK", code);

describe("security wave 2: outbound requests", () => {
  it("no server code calls fetch() itself: only src/lib/net/outbound.ts (browser-side files call their own app)", () => {
    const browser = new Set(["src/lib/auth/clientSignIn.ts", "src/lib/ward/store.ts"]);
    const server = [...files("src/lib"), ...files("src/app/api")].filter((f) => f !== "src/lib/net/outbound.ts" && !browser.has(f));
    const bad = server.filter((f) => {
      const src = readFileSync(path.join(ROOT, f), "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
      const shadows = /\b(const|let|function)\s+fetch\b|\bfetch\(range|\bfetch\(r:/.test(src); // a local function of that name
      return /globalThis\.fetch|https\.request\(|http\.request\(/.test(src) || (!shadows && /(^|[^.\w])fetch\(/m.test(src));
    });
    expect(bad).toEqual([]);
  });
  it("internal addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "fd00::1", "::ffff:10.0.0.1", "224.0.0.1"]) expect(isInternalAddress(ip), ip).toBe(true);
    for (const ip of ["8.8.8.8", "2606:4700::1111", "13.232.1.1"]) expect(isInternalAddress(ip), ip).toBe(false);
  });
  it("refuses http, literals, internal names, other hosts and suffix tricks; allows the list", async () => {
    expect(await refused(checkOutboundUrl("ABDM", "http://dev.abdm.gov.in/x"))).toBe("SCHEME");
    expect(await refused(checkOutboundUrl("ABDM", "https://169.254.169.254/latest/meta-data"))).toBe("INTERNAL_ADDRESS");
    expect(await refused(checkOutboundUrl("ABDM", "https://[::1]/"))).toBe("INTERNAL_ADDRESS");
    expect(await refused(checkOutboundUrl("ABDM", "https://metadata.google.internal/"))).toBe("INTERNAL_ADDRESS");
    expect(await refused(checkOutboundUrl("ABDM", "https://localhost/"))).toBe("INTERNAL_ADDRESS");
    expect(await refused(checkOutboundUrl("ABDM", "https://evil.example/"))).toBe("HOST_NOT_ALLOWED");
    expect(await refused(checkOutboundUrl("ABDM", "https://dev.abdm.gov.in.evil.example/"))).toBe("HOST_NOT_ALLOWED");
    expect(await refused(checkOutboundUrl("ABDM", "https://user:pw@dev.abdm.gov.in/"))).toBe("BAD_URL");
    expect(await refused(checkOutboundUrl("ABDM", "https://dev.abdm.gov.in/x"))).toBe("OK");
  });
  it("checks DNS answers: a listed host that resolves inside is refused", async () => {
    const inside = async () => [{ address: "10.0.0.7" }];
    const mixed = async () => [{ address: "13.232.1.1" }, { address: "127.0.0.1" }];
    const outside = async () => [{ address: "13.232.1.1" }];
    expect(await refused(checkOutboundUrl("ABDM", "https://dev.abdm.gov.in/", { resolve: true, lookup: inside }))).toBe("INTERNAL_ADDRESS");
    expect(await refused(checkOutboundUrl("ABDM", "https://dev.abdm.gov.in/", { resolve: true, lookup: mixed }))).toBe("INTERNAL_ADDRESS");
    expect(await refused(checkOutboundUrl("ABDM", "https://dev.abdm.gov.in/", { resolve: true, lookup: outside }))).toBe("OK");
  });
  it("never follows a redirect", async () => {
    let init: RequestInit | undefined;
    const r302 = (async (_u: string, i: RequestInit) => { init = i; return new Response(null, { status: 302, headers: { location: "https://169.254.169.254/" } }); }) as unknown as typeof fetch;
    expect(await refused(outboundFetch("GITHUB", "https://api.github.com/x", {}, { fetchImpl: r302 }))).toBe("REDIRECT");
    expect(init?.redirect).toBe("manual");
  });
});
