/**
 * OWASP ASVS 4.0.3 V2.1 (RAG Phase 7b, step 3) — the policy for every new password, wherever one is set (registration,
 * change, reset, a coming-of-age claim). Never at sign-in: an existing password keeps working until it is changed.
 *
 *   V2.1.1  at least 12 characters (after collapsing runs of spaces, V2.1.3)
 *   V2.1.2  up to 128 characters
 *   V2.1.4  any printable character, Unicode and emoji included
 *   V2.1.7  not a breached password (the bundled list of the 100,000 most used, src/lib/auth/breachedPasswords.ts), nor one with only digits or symbols added to one ("Password@123"), nor
 *           the account's own email or name: a local list (no new service, no password leaves the server)
 *   V2.1.9  no composition rules (no "one upper case, one digit")
 *
 * The messages say what to change and never echo the password.
 */
import { COMMON_PASSWORDS } from "./commonPasswords";
import { isBreachedPassword } from "./breachedPasswords";

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;

const COMMON = new Set(COMMON_PASSWORDS.map((p) => p.toLowerCase()));
/** Runs of digits, letters and keyboard rows, wrapping and either way ("123456789012", "zyxwvutsrqpo"). */
const SEQUENCES = ["0123456789".repeat(14), "abcdefghijklmnopqrstuvwxyz".repeat(6), "qwertyuiopasdfghjklzxcvbnm".repeat(6), "1qaz2wsx3edc4rfv5tgb6yhn7ujm8ik9ol0p".repeat(4)]
  .flatMap((q) => [q, [...q].reverse().join("")]);

/** The core of a password with digits and symbols added to either end ("P@ssword123!" → "p@ssword"). */
function core(pw: string): string {
  return pw.toLowerCase().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");
}

export interface PasswordContext { email?: string | null; names?: (string | null | undefined)[] }

/** Null when the password may be used; otherwise the reason, to show the person. */
export function checkNewPassword(password: unknown, ctx: PasswordContext = {}): string | null {
  if (typeof password !== "string") return "Choose a password.";
  const pw = password.replace(/ {2,}/g, " ");
  if ([...pw].length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters. A few unrelated words make a strong password.`;
  if ([...pw].length > MAX_PASSWORD_LENGTH) return `Use at most ${MAX_PASSWORD_LENGTH} characters.`;
  if (/[\u0000-\u001f\u007f]/.test(pw)) return "Use printable characters only.";
  const lower = pw.toLowerCase();
  const c = core(pw);
  const deLeet = c.replace(/@/g, "a").replace(/0/g, "o").replace(/1/g, "i").replace(/3/g, "e").replace(/\$/g, "s");
  const listed = (x: string) => COMMON.has(x) || isBreachedPassword(x);
  if (listed(lower) || listed(c) || listed(deLeet)) return "This password is too common: it appears in lists of breached passwords. Choose another.";
  if (/^(.)\1+$/u.test(pw) || SEQUENCES.some((q) => q.includes(lower))) return "Avoid repeated or sequential characters.";
  const local = (ctx.email ?? "").toLowerCase().split("@")[0] ?? "";
  if (local.length >= 4 && (c === local || lower === (ctx.email ?? "").toLowerCase() || lower.replace(/[^\p{L}\p{N}]/gu, "") === local.replace(/[^\p{L}\p{N}]/gu, ""))) return "Don't use your email address as your password.";
  const letters = lower.replace(/[^\p{L}]/gu, "");
  for (const n of ctx.names ?? []) {
    const name = (n ?? "").toLowerCase().replace(/[^\p{L}]/gu, "");
    if (name.length >= 4 && letters === name) return "Don't use your name as your password.";
  }
  return null;
}
