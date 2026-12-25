import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Security wave 2: every server-side request to an address that configuration can change goes through here
 * (interoperability base URLs, payment gateways, the console's imports, the AI and email providers). Rules:
 *
 *   - https only;
 *   - the host must be on the integration's allow-list (OUTBOUND_ALLOW_<INTEGRATION>="host,*.suffix" adds to it);
 *   - no address literal or metadata name: a private, loopback, link-local, carrier-grade NAT, multicast, reserved or
 *     cloud-metadata address is refused, and the host's DNS answers are all checked the same way before the request;
 *   - redirects are never followed (a 3xx is refused), so a redirect can't lead inside.
 *
 * Requests through an injected fetch (tests) skip only the DNS step: nothing reaches the network there.
 */
export type Integration = "ABDM" | "NHCX" | "RAZORPAY" | "VERCEL" | "GITHUB" | "VOYAGE" | "RESEND";
const DEFAULT_ALLOW: Record<Integration, string[]> = {
  ABDM: ["abdm.gov.in", "*.abdm.gov.in", "*.ndhm.gov.in"],
  NHCX: ["*.nha.gov.in", "*.abdm.gov.in"],
  RAZORPAY: ["api.razorpay.com"],
  VERCEL: ["api.vercel.com"],
  GITHUB: ["api.github.com"],
  VOYAGE: ["api.voyageai.com"],
  RESEND: ["api.resend.com"],
};
const METADATA_NAMES = new Set(["metadata", "metadata.google.internal", "metadata.goog", "instance-data", "instance-data.ec2.internal", "metadata.azure.com"]);

export class OutboundRefused extends Error {
  constructor(readonly code: "SCHEME" | "HOST_NOT_ALLOWED" | "INTERNAL_ADDRESS" | "DNS" | "REDIRECT" | "BAD_URL", readonly integration: Integration) {
    super(`Outbound request refused (${integration}: ${code}).`);
  }
}

export function allowList(integration: Integration, env: Record<string, string | undefined> = process.env): string[] {
  const extra = (env[`OUTBOUND_ALLOW_${integration}`] ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  return [...DEFAULT_ALLOW[integration], ...extra];
}
const hostAllowed = (host: string, list: string[]) => list.some((p) => (p.startsWith("*.") ? host.endsWith(p.slice(1)) && host.length > p.length - 1 : host === p));

/** True for any address that isn't a plain public unicast address. */
export function isInternalAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (v === 6) {
    const x = ip.toLowerCase().replace(/^\[|\]$/g, "");
    if (x === "::" || x === "::1") return true;
    const mapped = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isInternalAddress(mapped[1]);
    const first = parseInt(x.split(":")[0] || "0", 16);
    return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00 || x.startsWith("64:ff9b:") || x.startsWith("2001:db8:");
  }
  return true; // not an address at all: treat as internal
}

type Lookup = (host: string) => Promise<{ address: string }[]>;
const defaultLookup: Lookup = (host) => dnsLookup(host, { all: true, verbatim: true });

/** Checks an address before anything is sent; throws OutboundRefused. `resolve` checks the DNS answers too. */
export async function checkOutboundUrl(integration: Integration, raw: string, opts: { resolve?: boolean; lookup?: Lookup; env?: Record<string, string | undefined> } = {}): Promise<URL> {
  let url: URL;
  try { url = new URL(raw); } catch { throw new OutboundRefused("BAD_URL", integration); }
  if (url.protocol !== "https:") throw new OutboundRefused("SCHEME", integration);
  if (url.username || url.password) throw new OutboundRefused("BAD_URL", integration);
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (isIP(host)) throw new OutboundRefused("INTERNAL_ADDRESS", integration); // never an address literal
  if (METADATA_NAMES.has(host) || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) throw new OutboundRefused("INTERNAL_ADDRESS", integration);
  if (!hostAllowed(host, allowList(integration, opts.env))) throw new OutboundRefused("HOST_NOT_ALLOWED", integration);
  if (opts.resolve) {
    let answers: { address: string }[];
    try { answers = await (opts.lookup ?? defaultLookup)(host); } catch { throw new OutboundRefused("DNS", integration); }
    if (!answers.length || answers.some((a) => isInternalAddress(a.address))) throw new OutboundRefused("INTERNAL_ADDRESS", integration);
  }
  return url;
}

/** The one way out. Never follows a redirect. */
export async function outboundFetch(integration: Integration, url: string, init: RequestInit = {}, opts: { fetchImpl?: typeof fetch; lookup?: Lookup } = {}): Promise<Response> {
  await checkOutboundUrl(integration, url, { resolve: !opts.fetchImpl, lookup: opts.lookup });
  const res = await (opts.fetchImpl ?? fetch)(url, { ...init, redirect: "manual" });
  if (res.status >= 300 && res.status < 400) throw new OutboundRefused("REDIRECT", integration);
  return res;
}
