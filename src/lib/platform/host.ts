/**
 * Platform console (docs/PLATFORM_CONSOLE_DESIGN.md §1): the console's host. Pure (the proxy uses it).
 * ADMIN_HOST unset: the console is off everywhere.
 */
const hostOnly = (h: string | null | undefined) => (h ?? "").toLowerCase().trim();

export function isConsoleHost(host: string | null | undefined, env: Record<string, string | undefined> = process.env): boolean {
  // Command centre decision 7: a comma-separated list is allowed (the browser journeys add console.localhost, because
  // browsers refuse WebAuthn on an IP address). Each entry matches exactly as a single ADMIN_HOST did.
  const wants = hostOnly(env.ADMIN_HOST).split(",").map((w) => w.trim()).filter(Boolean);
  if (!wants.length) return false;
  const got = hostOnly(host);
  return wants.some((want) => (want.includes(":") ? got === want : got.split(":")[0] === want));
}

/** The console is /console (the public site already uses /platform/*). Paths the console host serves (everything else there is 404), and the console's own paths (404 on any other host). */
export const CONSOLE_PATH = /^\/console(\/|$)|^\/api\/console(\/|$)/;
export const CONSOLE_HOST_ALLOWED = /^\/console(\/|$)|^\/api\/console(\/|$)|^\/api\/scholar-auth\/(login|mfa|enrol|logout|me)$|^\/api\/account\/(mfa|sessions)$|^\/_next\/|^\/favicon\.ico$|^\/icon\.png$/;

/** The console's own CSP: nothing from anywhere else. */
export function consoleCspFor(nonce: string, opts: { dev: boolean; https: boolean }): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${opts.dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "frame-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(opts.https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}
