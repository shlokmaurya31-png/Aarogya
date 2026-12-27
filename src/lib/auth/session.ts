import { currentSigningKey, keyForVersion, splitVersioned } from "./keys";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "crypto";
import { cookies, headers } from "next/headers";
import type { Role } from "@prisma/client";
import { prisma } from "@/lib/db";
import { SESSION_COOKIE } from "./sessionCookie";
import { BACKGROUND_HEADER } from "./background";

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

// Security wave 1: a session-signing key of its own (HKDF from the root). Security wave 2: versioned, so the previous
// version still verifies during a rotation window (src/lib/auth/keys.ts); a cookie names its version (`.k<n>`, none: 0).
function sign(payload: string, key: Buffer): string {
  return createHmac("sha256", key).update(payload).digest("base64url");
}

function encode(session: SessionPayload): string {
  const payload = Buffer.from(JSON.stringify(session)).toString("base64url");
  const k = currentSigningKey("session");
  const signature = sign(payload, k.key);
  return k.version ? `${payload}.${signature}.k${k.version}` : `${payload}.${signature}`;
}

function decode(token: string): SessionPayload | null {
  const t = splitVersioned(token);
  if (!t) return null;
  const key = keyForVersion("session", t.version);
  if (!key) return null;
  const { body: payload, signature } = t;

  const expected = sign(payload, key);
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

/** `opts.wardDeviceId`: signed in on a registered ward tablet with its credential as the second factor (wardFactor.ts). */
export async function createSession(userId: string, role: Role, opts: { wardDeviceId?: string } = {}) {
  // Embed the caller's CURRENT tokenVersion so the cookie matches
  // requireSession's revocation check. Without this the cookie carries no
  // `ver` (read as 0) and any user whose tokenVersion was ever bumped — by a
  // password change, role change, or admin revoke — could never log back in,
  // since login kept minting ver-less cookies. `iat` feeds step-up auth.
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { tokenVersion: true } });
  const now = Date.now();
  const sid = randomBytes(32).toString("base64url");
  const ua = (await headers()).get("user-agent");
  await prisma.userSession.create({ data: { userId, tokenHash: sessionTokenHash(sid), expiresAt: new Date(now + SESSION_TTL_MS), device: deviceLabel(ua), keyVersion: currentSigningKey("session").version, ...(opts.wardDeviceId ? { wardDeviceId: opts.wardDeviceId, viaWardDevice: true } : {}) } });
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

/**
 * Decision 2c: a session bound to a registered ward tablet (UserSession.wardDeviceId) locks after 5 minutes idle
 * instead of ending at 30: it stays signed in, every request is refused until the nurse unlocks it (password, or
 * authenticator code), and it still ends at 12 hours. Every other session ends after 30 minutes idle.
 */
export const WARD_LOCK_IDLE_MS = 5 * 60_000;
type SessionState = "LIVE" | "LOCKED" | "DEAD";
async function sessionState(sid: string, now = Date.now(), touch = true): Promise<SessionState> {
  const row = await prisma.userSession.findUnique({ where: { tokenHash: sessionTokenHash(sid) }, select: { id: true, revokedAt: true, expiresAt: true, lastSeenAt: true, wardDeviceId: true, viaWardDevice: true } });
  if (!row || row.revokedAt || row.expiresAt.getTime() <= now) return "DEAD";
  // Security wave 2: a session whose second factor was the ward tablet lives only on that tablet (its credential).
  if (row.viaWardDevice) {
    const { WARD_DEVICE_COOKIE, wardDeviceFromCookie } = await import("./wardFactor");
    const d = await wardDeviceFromCookie((await cookies()).get(WARD_DEVICE_COOKIE)?.value);
    if (!d || d.id !== row.wardDeviceId) return "DEAD";
  }
  const idle = now - row.lastSeenAt.getTime();
  if (row.wardDeviceId ? idle > WARD_LOCK_IDLE_MS : idle > SESSION_IDLE_MS) return row.wardDeviceId ? "LOCKED" : "DEAD";
  // A screen refreshing itself is not someone using it: such a request is answered, and the idle time keeps running.
  if (touch && idle > TOUCH_MS && !(await headers()).has(BACKGROUND_HEADER)) await prisma.userSession.update({ where: { id: row.id }, data: { lastSeenAt: new Date(now) } });
  return "LIVE";
}

/** Reads and verifies the session cookie. Returns null if absent/invalid/expired, or (a ward tablet's) locked. */
export async function getSession(): Promise<SessionPayload | null> {
  const store = await cookies();
  const token = store.get(COOKIE_NAME)?.value;
  if (!token) return null;
  const session = decode(token);
  if (!session?.sid || (await sessionState(session.sid)) !== "LIVE") return null;
  // Security wave 1: also the account's revocation counter (every caller, not only requireSession), and the role as it
  // is now, not as the cookie remembers it.
  const user = await prisma.user.findUnique({ where: { id: session.userId }, select: { tokenVersion: true, role: true } });
  if (!user || (session.ver ?? 0) !== user.tokenVersion) return null;
  return { ...session, role: user.role };
}

/** Decision 2c: the session behind the cookie, live or locked (for unlocking a ward tablet), with its state. */
export async function getSessionAllowingLock(): Promise<{ session: SessionPayload; state: "LIVE" | "LOCKED" } | null> {
  const store = await cookies();
  const token = store.get(COOKIE_NAME)?.value;
  const session = token ? decode(token) : null;
  if (!session?.sid) return null;
  const state = await sessionState(session.sid, Date.now(), false);
  return state === "DEAD" ? null : { session, state };
}

/** Decision 2c: bind the current session to a registered ward tablet (the caller checked the device). */
export async function bindSessionToWardDevice(sid: string, wardDeviceId: string): Promise<void> {
  await prisma.userSession.update({ where: { tokenHash: sessionTokenHash(sid) }, data: { wardDeviceId, lastSeenAt: new Date() } });
}

/** Decision 2c: unlock a ward tablet's session (the caller checked the password or code). */
export async function unlockWardSession(sid: string): Promise<void> {
  await prisma.userSession.update({ where: { tokenHash: sessionTokenHash(sid) }, data: { lastSeenAt: new Date() } });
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
