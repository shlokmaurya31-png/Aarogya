import type { Prisma, ShareCategory } from "@prisma/client";
import { prisma } from "@/lib/db";
import { personAccess } from "@/lib/person/access";
import { queueForPersonTx } from "@/lib/messaging/queue";
import { queuePersonNotificationTx } from "@/lib/person/notifications";

/**
 * Clinic pilot (c) — a family member's report is ready: each proxy with the rights for that record category is told,
 * in the app and, on their own opt-in, by WhatsApp or SMS: "A report for a family member is ready." Never a name or a
 * detail, in either. A proxy without VIEW, or without the category, gets nothing.
 *
 * The decision goes through the access resolver (the PROXY way in, like every person-level read): one call per proxy
 * holding an ACTIVE grant, before the caller's transaction; the notices are queued inside it.
 */
export async function proxiesToTell(memberPersonId: string, category: ShareCategory): Promise<string[]> {
  const grants = await prisma.proxyGrant.findMany({ where: { memberPersonId, status: "ACTIVE" }, select: { proxyPersonId: true } });
  const out: string[] = [];
  for (const proxyPersonId of [...new Set(grants.map((g) => g.proxyPersonId))]) {
    const owner = await prisma.personAccount.findFirst({ where: { personId: proxyPersonId, role: "OWNER", endedAt: null }, select: { userId: true } });
    if (!owner) continue;
    const g = await personAccess({ kind: "PROXY", userId: owner.userId, permission: "VIEW" }, memberPersonId, "PROFILE");
    if (g?.proxy && g.proxy.categories.includes(category)) out.push(proxyPersonId);
  }
  return out;
}

/** Queues the notice to each proxy (in the app; WhatsApp/SMS by their opt-in). Idempotent per report and proxy. */
export async function tellProxiesTx(tx: Prisma.TransactionClient, proxies: string[], reportKey: string): Promise<number> {
  let told = 0;
  for (const proxyPersonId of proxies) {
    const n = await queuePersonNotificationTx(tx, { personId: proxyPersonId, kind: "FAMILY_REPORT_READY", dedupeKey: `FAMILY_REPORT_READY:${reportKey}:${proxyPersonId}` });
    if (!n) continue;
    await queueForPersonTx(tx, { personId: proxyPersonId, template: "FAMILY_REPORT_READY" });
    told += 1;
  }
  return told;
}
