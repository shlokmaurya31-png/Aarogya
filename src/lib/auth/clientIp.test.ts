import { describe, expect, it } from "vitest";
import { clientIp } from "./rateLimit";

/** The client address is trusted only from the platform's own header or from declared proxy hops; never as the client typed it. */
const h = (o: Record<string, string>) => new Headers(o);

describe("client address", () => {
  it("on Vercel: Vercel's own header, whatever X-Forwarded-For says", () => {
    expect(clientIp(h({ "x-vercel-forwarded-for": "203.0.113.7", "x-forwarded-for": "1.2.3.4" }), { VERCEL: "1" })).toBe("203.0.113.7");
  });
  it("with no platform and no declared proxies: X-Forwarded-For is not trusted", () => {
    expect(clientIp(h({ "x-forwarded-for": "1.2.3.4" }), {})).toBe("unknown");
  });
  it("behind declared proxy hops: the entry that many hops from the right (anything the client prepends is ignored)", () => {
    expect(clientIp(h({ "x-forwarded-for": "6.6.6.6, 198.51.100.9" }), { TRUSTED_PROXY_HOPS: "1" })).toBe("198.51.100.9");
    expect(clientIp(h({ "x-forwarded-for": "6.6.6.6, 198.51.100.9, 10.0.0.2" }), { TRUSTED_PROXY_HOPS: "2" })).toBe("198.51.100.9");
  });
});
