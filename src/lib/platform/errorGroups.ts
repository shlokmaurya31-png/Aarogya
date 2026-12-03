import { messageFingerprint } from "./scrub";

/**
 * Command centre §18.4: the error explorer's source. Every logError() is counted into a group: (kind, route, class
 * or code, fingerprint of the scrubbed message). The message itself is never stored or shown, only the hash of its
 * shape after scrubMessage() removed names, numbers, emails, phones, ids and quoted values. Writes are batched (one
 * upsert per group every few seconds) and never throw: logging must not fail the request.
 */
type Key = { kind: string; route: string; errorClass: string; fingerprint: string };
const pending = new Map<string, Key & { n: number }>();
let timer: ReturnType<typeof setTimeout> | null = null;
const enabled = () => typeof process !== "undefined" && process.env.NEXT_RUNTIME !== "edge" && !process.env.VITEST && process.env.ERROR_GROUPS !== "off";

export function countError(scope: string, err: unknown): void {
  if (!enabled()) return;
  const name = err instanceof Error ? err.name : typeof err;
  const code = (err as { code?: unknown } | null)?.code;
  const errorClass = `${name}${typeof code === "string" && /^[A-Z0-9_]{1,16}$/.test(code) ? `:${code}` : ""}`.slice(0, 80);
  const route = String(scope).slice(0, 120);
  const key: Key = { kind: route.split(".")[0] || "app", route, errorClass, fingerprint: messageFingerprint(err instanceof Error ? err.message : String(err)) };
  const k = `${key.kind}|${key.route}|${key.errorClass}|${key.fingerprint}`;
  const p = pending.get(k);
  if (p) p.n += 1; else pending.set(k, { ...key, n: 1 });
  if (!timer) { timer = setTimeout(() => { timer = null; void flushErrorGroups(); }, 3000); (timer as { unref?: () => void }).unref?.(); }
}

/** Writes the batched counts (also called directly by gates). */
export async function flushErrorGroups(): Promise<number> {
  if (!pending.size) return 0;
  const batch = [...pending.values()]; pending.clear();
  try {
    const { prisma } = await import("@/lib/db");
    for (const g of batch) {
      await prisma.platformErrorGroup.upsert({
        where: { kind_route_errorClass_fingerprint: { kind: g.kind, route: g.route, errorClass: g.errorClass, fingerprint: g.fingerprint } },
        create: { kind: g.kind, route: g.route, errorClass: g.errorClass, fingerprint: g.fingerprint, count: g.n },
        update: { count: { increment: g.n }, lastSeenAt: new Date() },
      });
    }
  } catch { /* never let error counting fail anything, and never log here (it would recurse) */ }
  return batch.length;
}

/** Housekeeping: groups not seen for 30 days go (the tick). */
export async function purgeErrorGroups(now = new Date()): Promise<number> {
  const { prisma } = await import("@/lib/db");
  return (await prisma.platformErrorGroup.deleteMany({ where: { lastSeenAt: { lt: new Date(now.getTime() - 30 * 86_400_000) } } })).count;
}
