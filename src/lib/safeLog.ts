/**
 * RAG Phase 7, step 7.6 — logging an error by its kind only: its name and, for a database or provider error, its short
 * code. Never its message, arguments, response body or stack: a raw error can carry the request's or the query's
 * values (a Prisma validation error prints its arguments), and those can be patient data. Operators correlate by time
 * and route; the error's detail stays in the process, never in a log.
 */
import { countError } from "./platform/errorGroups";

export function logError(scope: string, err: unknown): void {
  countError(scope, err); // command centre §18.4: counted into a scrubbed group (never the message)
  const name = err instanceof Error ? err.name : typeof err;
  const code = (err as { code?: unknown } | null)?.code;
  console.error(`${scope} failed: ${name}${typeof code === "string" && /^[A-Z0-9_]{1,16}$/.test(code) ? ` (${code})` : ""}`);
}
