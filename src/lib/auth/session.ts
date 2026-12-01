import { createHash, createHmac, randomBytes, timingSafeEqual } from "crypto";
import { cookies, headers } from "next/headers";
import type { Role } from "@prisma/client";
import { prisma } from "@/lib/db";
import { SESSION_COOKIE } from "./sessionCookie";

/**
 * Aarogya Scholar sessions are an httpOnly, HMAC-signed cookie — not a JWT
 * library, not a third-party session store. The payload is small and the
 * signature is verified server-side on every request; the browser can read
 * neither the role nor the signing key. Rotating AUTH_SECRET invalidates
 * every session at once (coarse revocation, acceptable for v1 — see
 * docs/STUDENT_PLATFORM_ARCHITECTURE.md §2.2 for the production follow-up).
 */

const COOKIE_NAME = SESSION_COOKIE;
/**
 * RAG Phase 7b (OWASP ASVS V3.3.2, level 2): a session ends 12 hours after sign-in, or after 30 minutes with no
 * request, whichever is first; and on sign-out, sign-out of that device, or any credential change. Each sign-in is a
 * UserSession row (only the sha-256 of the cookie's random id is stored), so the person can see their sessions and end
 * one (V3.3.4). A cookie from before (no session id) is no longer accepted: one more sign-in.
 */
export const SESSION_TTL_MS = 1000 * 60 * 60 * 12;
export const SESSION_IDLE_MS = 1000 * 60 * 30;
/** How stale lastSeenAt may get before a request refreshes it (one write a minute at most). */
const TOUCH_MS = 60_000;
export const sessionTokenHash = (sid: string) => createHash("sha256").update(sid).digest("hex");

export interface SessionPayload {
  userId: string;
  role: Role;
  exp: number;
  /**
   * Phase C4 — revocation. Sessions are stateless HMAC cookies with no
   * server record, so this counter IS the revocation mechanism:
   * requireSession compares it against User.tokenVersion and refuses a
   * mismatch. Bumping the version invalidates every cookie ever issued to
   * that user, which is what makes logout-all, password change, role change
   * and admin revoke take effect without a session table that grows without
   * bound. Optional so pre-C4 cookies still decode (treated as 0).
   */
  ver?: number;
  /** Issued-at, feeding step-up auth. Absent means "cannot tell" = too old. */
  iat?: number;
  /** RAG Phase 7b: the session's random id (its UserSession row holds the sha-256). */
  sid?: string;
}

function getSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret) {
    throw new Error(
      "AUTH_SECRET is not configured. Set it in .env (see .env.example) before using Aarogya Scholar auth."
    );
  }
  return secret;
}

function sign(payload: string): string {
  return createHmac("sha256", getSecret()).update(payload).digest("base64url");
}

function encode(session: SessionPayload): string {
  const payload = Buffer.from(JSON.stringify(session)).toString("base64url");
  const signature = sign(payload);
  return `${payload}.${signature}`;
}

function decode(token: string): SessionPayload | null {
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;

  const expected = sign(payload);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    const session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as SessionPayload;
    if (typeof session.exp !== "number" || session.exp < Date.now()) return null;
    return session;
  } catch {
    return null;
  }
}

export async function createSession(userId: string, role: Role) {
  // Embed the caller's CURRENT tokenVersion so the cookie matches
  // requireSession's revocation check. Without this the cookie carries no
  // `ver` (read as 0) and any user whose tokenVersion was ever bumped — by a
  // password change, role change, or admin revoke — could never log back in,
  // since login kept minting ver-less cookies. `iat` feeds step-up auth.
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { tokenVersion: true } });
  const now = Date.now();
  const sid = randomBytes(32).toString("base64url");
  const ua = (await headers()).get("user-agent");
  await prisma.userSession.create({ data: { userId, tokenHash: sessionTokenHash(sid), expiresAt: new Date(now + SESSION_TTL_MS), device: deviceLabel(ua) } });
  const session: SessionPayload = {
    userId,
    role,
    exp: now + SESSION_TTL_MS,
    ver: user?.tokenVersion ?? 0,
    iat: now,
    sid,
  };
  const store = await cookies();
  store.set(COOKIE_NAME, encode(session), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  });
}

export async function destroySession() {
  const store = await cookies();
  const token = store.get(COOKIE_NAME)?.value;
  const sid = token ? decode(token)?.sid : undefined;
  if (sid) await prisma.userSession.updateMany({ where: { tokenHash: sessionTokenHash(sid), revokedAt: null }, data: { revokedAt: new Date() } });
  store.delete(COOKIE_NAME);
}

/** "Chrome on Android", "Safari on iPhone", … from a user agent; never more (no version, no address). */
export function deviceLabel(ua: string | null | undefined): string | null {
  if (!ua) return null;
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /node|undici|curl/i.test(ua) ? "A script" : "A browser";
  const os = /iPhone|iPad/.test(ua) ? "iPhone or iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : null;
  return (os ? `${browser} on ${os}` : browser).slice(0, 120);
}

/** The cookie's session, if its row is live: not revoked, not past 12 hours, not idle 30 minutes. Refreshes lastSeenAt. */
async function liveSession(sid: string, now = Date.now()): Promise<boolean> {
  const row = await prisma.userSession.findUnique({ where: { tokenHash: sessionTokenHash(sid) }, select: { id: true, revokedAt: true, expiresAt: true, lastSeenAt: true } });
  if (!row || row.revokedAt || row.expiresAt.getTime() <= now || now - row.lastSeenAt.getTime() > SESSION_IDLE_MS) return false;
  if (now - row.lastSeenAt.getTime() > TOUCH_MS) await prisma.userSession.update({ where: { id: row.id }, data: { lastSeenAt: new Date(now) } });
  return true;
}

/** Reads and verifies the session cookie. Returns null if absent/invalid/expired. */
export async function getSession(): Promise<SessionPayload | null> {
  const store = await cookies();
  const token = store.get(COOKIE_NAME)?.value;
  if (!token) return null;
  const session = decode(token);
  if (!session?.sid || !(await liveSession(session.sid))) return null;
  return session;
}

/**
 * Age of the session's authentication, in milliseconds.
 *
 * Returns null when the cookie predates C4 and carries no `iat`. Callers MUST
 * treat null as "too old" — the step-up check in the authorization engine does
 * exactly that, because an unknown authentication age is not evidence of a
 * recent one.
 */
export function sessionAuthAgeMs(session: SessionPayload, now = Date.now()): number | null {
  if (typeof session.iat !== "number") return null;
  return Math.max(0, now - session.iat);
}
