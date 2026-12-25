import { createHash } from "node:crypto";

/**
 * Command centre §18.4: normalising text that might carry values before the console shows or stores it.
 *
 *   fingerprint(sql)  a query with every literal replaced by ?: strings, numbers, lists of values, uuids, emails,
 *                     phone numbers, dates, booleans in comparisons; whitespace collapsed; capped at 300 characters
 *   scrubMessage(s)   an error message with every digit run, email, phone, uuid, token-like string, quoted value and
 *                     capitalised name pair removed; only its shape is kept, and it is hashed before it is stored
 *
 * Neither is ever reversed: the console stores and shows only the result.
 */
export function fingerprint(sql: string): string {
  let s = String(sql ?? "");
  s = s.replace(/--[^\n]*/g, " ").replace(/\/\*[\s\S]*?\*\//g, " ");
  s = s.replace(/'(?:[^']|'')*'/g, "?");                                     // string literals
  s = s.replace(/\$\d+/g, "?");                                               // bind parameters
  s = s.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "?");
  s = s.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "?");
  s = s.replace(/(?<![\w"$])[-+]?\d+(?:\.\d+)?(?:e[-+]?\d+)?(?![\w"])/gi, "?"); // numbers (not inside identifiers)
  s = s.replace(/\b(true|false|null)\b/gi, "?");
  s = s.replace(/\(\s*\?(?:\s*,\s*\?)+\s*\)/g, "(?)");                       // IN (?, ?, ?) → (?)
  s = s.replace(/ARRAY\[[^\]]*\]/gi, "ARRAY[?]");
  s = s.replace(/\s+/g, " ").trim();
  return s.length > 300 ? `${s.slice(0, 297)}...` : s;
}

export function scrubMessage(msg: string): string {
  return String(msg ?? "")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "<email>")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<id>")
    .replace(/\bc[a-z0-9]{20,}\b/g, "<id>")
    .replace(/[A-Za-z0-9_-]{24,}/g, "<token>")
    .replace(/(["'`])(?:(?!\1).){1,200}\1/g, "<value>")
    .replace(/\+?\d[\d\s-]{5,}\d/g, "<number>")
    .replace(/\d+/g, "<n>")
    .replace(/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+\b/g, "<name>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

/** The stored form of a message: a hash of its scrubbed shape (12 hex characters). */
export const messageFingerprint = (msg: string) => createHash("sha256").update(scrubMessage(msg)).digest("hex").slice(0, 12);
