import { prisma } from "@/lib/db";
import { acceptedSigningKeys, currentSigningVersion, rootFor, type VersionedPurpose } from "./keys";

/**
 * Security wave 2: what `npm run keys:rotate:check` prints. Per signing purpose: the current version, the previous one
 * still accepted (and until when), whether each needed root is configured (never its value); and the versions live
 * sessions were signed with, so the previous key is retired only when nothing uses it.
 */
const PURPOSES: VersionedPurpose[] = ["session", "password-reset", "linking", "storage-download"];
type Env = Record<string, string | undefined>;

export async function rotationReport(env: Env = process.env, now = new Date()) {
  const purposes = PURPOSES.map((purpose) => {
    const current = currentSigningVersion(purpose, env);
    let accepted: number[] = [], problem: string | null = null;
    try { accepted = acceptedSigningKeys(purpose, env, now.getTime()).map((k) => k.version); } catch (e) { problem = e instanceof Error ? e.message : "not configured"; }
    return { purpose, current, currentConfigured: !!rootFor(purpose, current, env), accepted, previousUntil: env.SIGNING_KEY_PREVIOUS_UNTIL ?? null, problem };
  });
  const live = await prisma.userSession.groupBy({ by: ["keyVersion"], where: { revokedAt: null, expiresAt: { gt: now } }, _count: { _all: true } });
  const sessionsByVersion = Object.fromEntries(live.map((r) => [String(r.keyVersion), r._count._all]));
  const sessionVersions = Object.keys(sessionsByVersion).map(Number);
  const s = purposes.find((p) => p.purpose === "session")!;
  // Sessions signed with a version no longer accepted are already dead (they'll fail to verify): say so.
  const orphaned = sessionVersions.filter((v) => !s.accepted.includes(v));
  return { purposes, sessionsByVersion, orphanedSessionVersions: orphaned, ok: purposes.every((p) => p.currentConfigured && !p.problem) };
}
