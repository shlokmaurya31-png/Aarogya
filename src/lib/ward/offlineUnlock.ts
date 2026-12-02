import { scryptAsync } from "@noble/hashes/scrypt";

/**
 * Decision 3c (RAG Phase 8a): checking the nurse's password on a registered ward tablet with no network.
 *
 *   set        after an online password check (sign-in, or an online unlock), the server issues a fresh per-device salt
 *              and scrypt parameters at least its own (N = 2^15, r = 8, p = 3) and the facility's offline limit; the
 *              tablet derives the verifier from the password just typed and keeps it encrypted under its own key
 *   check      only before that limit; 5 wrong tries and the verifier is forgotten: the tablet stays locked until it is
 *              back online (an online unlock). Records already queued stay encrypted on the tablet and sync later
 *   forget     at each sync the server says whether it's still good (a password change, sign-out everywhere, revocation,
 *              a locked account or a revoked tablet all end it); if not, the tablet forgets it
 *
 * The verifier never leaves the tablet; the server never sees or stores it.
 */
export const MAX_OFFLINE_TRIES = 5;
/** The server's own scrypt minimum (src/lib/auth/password.ts SCRYPT_PARAMS): an issue weaker than this is refused. */
export const MIN_PARAMS = { logN: 15, r: 8, p: 3, keyLength: 64 } as const;

export interface IssuedVerifier { id: string; salt: string; logN: number; r: number; p: number; keyLength: number; expiresAt: string }
export interface StoredVerifier extends IssuedVerifier { deviceId: string; verifier: string }
export interface UnlockStore {
  getVerifier(): Promise<StoredVerifier | null>;
  setVerifier(v: StoredVerifier | null): Promise<void>;
  getFailures(): Promise<number>;
  setFailures(n: number): Promise<void>;
}
export type OfflineUnlockResult =
  | { ok: true }
  | { ok: false; reason: "NOT_SET_UP" | "EXPIRED" | "LOCKED_UNTIL_ONLINE" }
  | { ok: false; reason: "WRONG"; triesLeft: number };

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export function strongEnough(v: Pick<IssuedVerifier, "logN" | "r" | "p" | "keyLength">): boolean {
  return v.logN >= MIN_PARAMS.logN && v.r >= MIN_PARAMS.r && v.p >= MIN_PARAMS.p && v.keyLength >= MIN_PARAMS.keyLength;
}

export async function deriveVerifier(password: string, v: Pick<IssuedVerifier, "salt" | "logN" | "r" | "p" | "keyLength">): Promise<string> {
  return hex(await scryptAsync(password.normalize("NFKC"), v.salt, { N: 2 ** v.logN, r: v.r, p: v.p, dkLen: v.keyLength, maxmem: 2 ** 31 }));
}

function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Keep a newly issued verifier (after the online check of `password`). */
export async function rememberVerifier(store: UnlockStore, deviceId: string, issued: IssuedVerifier, password: string): Promise<boolean> {
  if (!strongEnough(issued)) return false;
  await store.setVerifier({ ...issued, deviceId, verifier: await deriveVerifier(password, issued) });
  await store.setFailures(0);
  return true;
}

/** The offline check. */
export async function unlockOffline(store: UnlockStore, password: string, now = Date.now()): Promise<OfflineUnlockResult> {
  const failures = await store.getFailures();
  if (failures >= MAX_OFFLINE_TRIES) return { ok: false, reason: "LOCKED_UNTIL_ONLINE" };
  const v = await store.getVerifier();
  if (!v) return { ok: false, reason: "NOT_SET_UP" };
  if (now >= Date.parse(v.expiresAt)) { await store.setVerifier(null); return { ok: false, reason: "EXPIRED" }; }
  if (sameHex(await deriveVerifier(password, v), v.verifier)) { await store.setFailures(0); return { ok: true }; }
  const n = failures + 1;
  await store.setFailures(n);
  if (n >= MAX_OFFLINE_TRIES) { await store.setVerifier(null); return { ok: false, reason: "LOCKED_UNTIL_ONLINE" }; }
  return { ok: false, reason: "WRONG", triesLeft: MAX_OFFLINE_TRIES - n };
}

/** An online unlock (the server checked it): the count starts again. */
export async function onlineUnlockSucceeded(store: UnlockStore): Promise<void> {
  await store.setFailures(0);
}

/** At sync: ask the server whether the verifier is still good; forget it if not. Network errors change nothing. */
export async function refreshVerifier(store: UnlockStore, ask: (deviceId: string, verifierId: string) => Promise<boolean | null>): Promise<"KEPT" | "FORGOTTEN" | "NONE" | "UNKNOWN"> {
  const v = await store.getVerifier();
  if (!v) return "NONE";
  const valid = await ask(v.deviceId, v.id);
  if (valid === null) return "UNKNOWN";
  if (!valid) { await store.setVerifier(null); return "FORGOTTEN"; }
  return "KEPT";
}

export function offlineUnlockMessage(r: Exclude<OfflineUnlockResult, { ok: true }>): string {
  switch (r.reason) {
    case "NOT_SET_UP": return "Offline unlock isn't set up on this tablet. Unlocking needs the network; your records stay on this tablet.";
    case "EXPIRED": return "Offline unlock has passed the hospital's offline limit. Unlocking needs the network; your records stay on this tablet.";
    case "LOCKED_UNTIL_ONLINE": return "Too many wrong tries: this tablet stays locked until it's back online. Your records stay safe and encrypted on it.";
    case "WRONG": return `That didn't match. ${r.triesLeft} ${r.triesLeft === 1 ? "try" : "tries"} left offline.`;
  }
}
