import { consoleOrRedirect } from "@/lib/platform/page";
import { prisma } from "@/lib/db";
import { Card, Page, Table, when } from "@/components/console/ui";

/** Console 2 (§14 l): platform staff, roles, last active, authenticator status, and each person's console actions. */
export default async function Team({ searchParams }: { searchParams: Promise<{ person?: string }> }) {
  await consoleOrRedirect();
  const person = (await searchParams).person;
  const members = await prisma.platformMember.findMany({ orderBy: { createdAt: "asc" }, select: { id: true, role: true, removedAt: true, createdAt: true, user: { select: { id: true, email: true, displayName: true, mfaEnabledAt: true, sessions: { orderBy: { lastSeenAt: "desc" }, take: 1, select: { lastSeenAt: true } } } } } });
  const feed = await prisma.platformAuditLog.findMany({ where: person ? { actorUserId: person } : { actorUserId: { not: null } }, orderBy: { at: "desc" }, take: 100, select: { at: true, actorUserId: true, action: true, targetType: true, outcome: true } });
  const name = new Map(members.map((m) => [m.user.id, m.user.displayName ?? m.user.email]));
  return (
    <Page title="Team" intro="Platform staff, their console roles, when they were last active and whether their authenticator is on; pending members are those who haven't signed in yet.">
      <Table caption="Platform staff" columns={["Member", "Role", "Authenticator", "Last active", "Since", "Activity"]} rows={members.map((m) => [`${m.user.displayName ?? ""} ${m.user.email}`.trim(), m.removedAt ? `removed ${when(m.removedAt)}` : m.role.replace("PLATFORM_", "").toLowerCase(), m.user.mfaEnabledAt ? "on" : "not yet", m.user.sessions[0] ? when(m.user.sessions[0].lastSeenAt) : "pending (never signed in)", when(m.createdAt), <a key="f" href={`?person=${m.user.id}`} className="underline">actions</a>])} />
      <Card title={person ? `Console actions by ${name.get(person) ?? person}` : "Console actions by person"}><Table caption="Activity feed" columns={["When", "Who", "Action", "Target", "Outcome"]} rows={feed.map((f) => [when(f.at), name.get(f.actorUserId ?? "") ?? f.actorUserId ?? "system", f.action, f.targetType ?? "—", f.outcome])} empty="Nothing yet." /></Card>
    </Page>
  );
}
