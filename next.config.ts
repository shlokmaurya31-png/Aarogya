import type { NextConfig } from "next";
import { SESSION_COOKIE } from "./src/lib/auth/sessionCookie";
import { ABDM_CALLBACK_PATHS } from "./src/lib/hospital/interoperability/abdm/contract";
import { DEVICE_SCREENS, permissionsPolicy } from "./src/lib/security/devicePolicy";

// Security headers on every response. The pages' Content-Security-Policy (nonce-based, per request) is set in
// src/proxy.ts (RAG Phase 7); the API's lock-down policy is below.
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Microphone: voice input in the AI assistant. Camera and geolocation: none, except on the screens listed in
  // src/lib/security/devicePolicy.ts (set below, after this, so they override it there).
  { key: "Permissions-Policy", value: permissionsPolicy() },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  // RAG Phase 8a (the ZAP baseline, security/zap-triage.json): no other origin's window keeps a handle on ours (popups
  // allowed: a hospital's payment checkout may open one), and no other origin may load our responses.
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  // RAG Phase 8a (the ZAP baseline): no "X-Powered-By: Next.js".
  poweredByHeader: false,
  // Platform console: in development, Next serves its own assets and live reload only to localhost unless told
  // otherwise; the console's host (ADMIN_HOST, e.g. 127.0.0.1) needs them too, or its pages never become interactive.
  // Development only (production ignores this setting).
  allowedDevOrigins: process.env.ADMIN_HOST ? [process.env.ADMIN_HOST.split(":")[0]] : [],
  // The document pipeline renders PDF pages with pdf.js on @napi-rs/canvas (a
  // native addon); both load from node_modules at runtime, not bundled.
  // (sharp is already on Next's built-in list.)
  serverExternalPackages: ["@napi-rs/canvas", "pdfjs-dist"],
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Flagship 4 (3): no API response and no signed-in response may be
      // stored by the browser or a service worker. The session cookie marks
      // a signed-in request; Next's immutable /_next/static files are left be.
      { source: "/api/:path*", headers: [{ key: "Cache-Control", value: "no-store" }, { key: "Content-Security-Policy", value: "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" }] },
      { source: "/((?!_next/static|_next/image).*)", has: [{ type: "cookie", key: SESSION_COOKIE }], headers: [{ key: "Cache-Control", value: "private, no-store" }] },
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
      // Flagship 4c: the ward tablet's service worker is always fetched fresh (node_modules/next/dist/docs/01-app/02-guides/progressive-web-apps.md §8).
      // The few screens that use a device feature (the last matching header wins).
      ...Object.entries(DEVICE_SCREENS).map(([source, allow]) => ({ source, headers: [{ key: "Permissions-Policy", value: permissionsPolicy(allow) }] })),
      { source: "/ward-sw.js", headers: [{ key: "Content-Type", value: "application/javascript; charset=utf-8" }, { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
    ];
  },
  async rewrites() {
    // ABDM appends these protocol-defined paths to our registered callback
    // base URL; the handler lives at a single dynamic route keyed by kind.
    return Object.entries(ABDM_CALLBACK_PATHS).map(([kind, path]) => ({
      source: path,
      destination: `/api/hospital/interoperability/abdm/callback/${kind}`,
    }));
  },
};

export default nextConfig;
