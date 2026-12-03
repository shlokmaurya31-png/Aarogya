import { prisma } from "@/lib/db";
import { logError } from "@/lib/safeLog";
import { LANGUAGES, SPECIALTY_CODES } from "./vocab";
import type { searchDirectory } from "./directory";

/**
 * Console 3 (§14 e): a directory search that found nobody, recorded for the console's "gaps" (which specialties, in
 * which languages, people look for and can't find). Only the requested specialty and language, each checked against
 * the fixed lists, so no free text is ever stored; never who searched, never the point they searched near (the
 * search's location is coordinates, too precise to keep), never an account. City and state stay empty: the search has
 * no city or state field. Recording never changes or delays the answer (a failure is logged by kind only).
 */
export async function recordDirectoryMiss(q: { specialty?: string; symptom?: string; language?: string }, result: Awaited<ReturnType<typeof searchDirectory>>): Promise<boolean> {
  if (result.results.length) return false;
  const specialty = q.specialty && (SPECIALTY_CODES as readonly string[]).includes(q.specialty) ? q.specialty : (result as { symptom?: { specialties?: string[] } }).symptom?.specialties?.[0] ?? null;
  const language = q.language && (LANGUAGES as readonly string[]).includes(q.language) ? q.language : null;
  if (!specialty && !language) return false; // an unfiltered search that found nobody isn't a gap
  try {
    await prisma.directorySearchMiss.create({ data: { specialty: specialty && (SPECIALTY_CODES as readonly string[]).includes(specialty) ? specialty : null, language, city: null } });
    return true;
  } catch (err) {
    logError("doctors.directoryMiss", err);
    return false;
  }
}
