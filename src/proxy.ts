import { SESSION_COOKIE } from "@/lib/auth/sessionCookie";
import { NextResponse, type NextRequest } from "next/server";
import { CONSOLE_HOST_ALLOWED, CONSOLE_PATH, consoleCspFor, isConsoleHost } from "@/lib/platform/host";

/**
 * RAG Phase 7 (app-wide) — a strict Content-Security-Policy on every page, with a fresh nonce per request
 * (node_modules/next/dist/docs/01-app/02-guides/content-security-policy.md). Scripts run only with the nonce, or when
 * loaded by a script that has it ('strict-dynamic': Razorpay's checkout, inserted by the insurance page); no
 * 'unsafe-inline' for scripts (no 'unsafe-eval' outside development). Styles keep 'unsafe-inline': React and the
 * animation library set inline style attributes, which a nonce can't cover. API routes get their own lock-down policy
 * (next.config.ts). The other security headers are in next.config.ts.
 */
export function cspFor(nonce: string, opts: { dev: boolean; https: boolean }): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${opts.dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "img-src 'self' data: blob: https://images.unsplash.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "media-src 'self' blob: https://d8j0ntlcm91z4.cloudfront.net",
    "connect-src 'self' https://api.razorpay.com https://lumberjack.razorpay.com",
    "frame-src 'self' https://api.razorpay.com https://checkout.razorpay.com",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(opts.https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

export function proxy(request: NextRequest) {
  // Platform console (docs/PLATFORM_CONSOLE_DESIGN.md §1): only on ADMIN_HOST, and ADMIN_HOST serves only the console.
  const path = request.nextUrl.pathname;
  const consoleHost = isConsoleHost(request.headers.get("host"));
  // A path this host doesn't serve becomes the app's own 404 (with every security header and the CSP, as any page).
  const blocked = consoleHost ? !CONSOLE_HOST_ALLOWED.test(path) : CONSOLE_PATH.test(path);
  // API routes: the host check only (their own policy is in next.config.ts).
  if (path.startsWith("/api/")) {
    const r = blocked ? NextResponse.rewrite(new URL("/api/__not-found", request.url)) : NextResponse.next();
    if (consoleHost) r.headers.set("X-Robots-Tag", "noindex, nofollow");
    return r;
  }
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const opts = { dev: process.env.NODE_ENV === "development", https: request.nextUrl.protocol === "https:" };
  const csp = consoleHost ? consoleCspFor(nonce, opts) : cspFor(nonce, opts);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = blocked
    ? NextResponse.rewrite(new URL("/__not-found", request.url), { request: { headers: requestHeaders } })
    : NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  // A nonce makes every page render per request, which Next marks private. With no session the page holds nothing
  // private: "no-cache" fetches it fresh (a new nonce) on every visit, and the service worker may keep a copy for
  // offline use. A signed-in request keeps "private, no-store" (next.config.ts).
  if (consoleHost) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    response.headers.set("Cache-Control", "private, no-store");
  } else if (!request.cookies.has(SESSION_COOKIE)) response.headers.set("Cache-Control", "public, no-cache");
  return response;
}

export const config = {
  matcher: [
    {
      // Every page; not the API (its own policy), static build files, image optimisation, or a link prefetch.
      source: "/((?!api|_next/static|_next/image|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
    // Platform console: the host check on every API route, and on the console's pages even when prefetched.
    "/api/:path*",
    "/console/:path*",
  ],
};
