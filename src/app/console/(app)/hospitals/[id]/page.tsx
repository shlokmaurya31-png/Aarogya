import { notFound } from "next/navigation";
import { consoleOrRedirect } from "@/lib/platform/page";
import { may } from "@/lib/platform/access";
import { prisma } from "@/lib/db";
import { Card, Table, when } from "@/components/console/ui";
import { Breakdown, Kpi, KpiGrid } from "@/components/console/metrics";
import { MetricChart } from "@/components/console/MetricChart";
import { MetricsScreen, grid2, queryOf } from "@/components/console/screen";
import { ConsoleAction, REASON } from "@/components/console/ConsoleAction";
import { parseFilters, parseRange } from "@/lib/platform/metrics/query";
import { filterOptions } from "@/lib/platform/metrics/filters";
import { facilityBudgetUse, hospitalMetrics, hospitalStaffWeekly } from "@/lib/platform/metrics/screens";
import { MFA_REQUIRED_ROLES } from "@/lib/auth/mfaPolicy";

/**
 * Console 2 (§14 b): one hospital. Its pipeline stage and timeline, staff by role and authenticator progress (counts),
 * activity and AI from the rollups, its switches and integrations, knowledge documents (counts), support tickets, the
 * console's actions on it and the team's notes. Operational data only: no patient appears.
 */
export default async function Hospital({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await consoleOrRedirect();
  const { id } = await params;
  const q = await searchParams;
  const range = parseRange(q), filters = parseFilters(q);
  const org = await prisma.organization.findUnique({ where: { id }, select: { id: true, name: true, status: true, createdAt: true, facilities: { select: { id: true, name: true, city: true, stateName: true, status: true, timeZone: true, aiSwitch: { select: { enabled: true } }, wards: { select: { offlineEnabled: true } } } } } });
  if (!org) notFound();
  const facilityIds = org.facilities.map((f) => f.id);
  const [lead, members, integrations, knowledge, tickets, audit, notes, m] = await Promise.all([
    prisma.platformLead.findUnique({ where: { organizationId: id }, select: { id: true, stage: true, events: { orderBy: { at: "asc" }, select: { fromStage: true, toStage: true, at: true } } } }),
    prisma.facilityMembership.findMany({ where: { facilityId: { in: facilityIds }, status: "ACTIVE" }, select: { user: { select: { role: true, mfaEnabledAt: true } } } }),
    prisma.interopConnection.findMany({ where: { facilityId: { in: facilityIds } }, select: { facilityId: true, system: true, environment: true, enabled: true, status: true } }),
    prisma.knowledgeDocument.count({ where: { organizationId: id } }),
    prisma.supportTicket.findMany({ where: { organizationId: id }, orderBy: { openedAt: "desc" }, take: 20, select: { id: true, subject: true, status: true, openedAt: true } }),
    prisma.platformAuditLog.findMany({ where: { OR: [{ targetId: id }, { targetId: { in: facilityIds } }] }, orderBy: { at: "desc" }, take: 30, select: { at: true, action: true, actorRole: true, outcome: true } }),
    prisma.platformNote.findMany({ where: { organizationId: id }, orderBy: { at: "desc" }, take: 30, select: { at: true, text: true } }),
    hospitalMetrics(id, range),
  ]);
  const staffWeekly = await hospitalStaffWeekly(id, range, filters);
  const budgets = await facilityBudgetUse(range, { organizationId: id });
  const pendingKnowledge = await prisma.knowledgeDocumentVersion.count({ where: { document: { organizationId: id }, approvalStatus: "SUBMITTED" } });
  const failedKnowledge = await prisma.knowledgeDocumentVersion.count({ where: { document: { organizationId: id }, ingestionStatus: "FAILED" } });
  const byRole = new Map<string, number>();
  for (const x of members) byRole.set(x.user.role, (byRole.get(x.user.role) ?? 0) + 1);
  const required = members.filter((x) => MFA_REQUIRED_ROLES.has(x.user.role));
  const enrolled = required.filter((x) => x.user.mfaEnabledAt).length;
  const change = may(me.role, "CHANGE"), support = may(me.role, "SUPPORT");
  return (
    <MetricsScreen title={org.name} intro={`Status ${org.status.toLowerCase()} · onboarded ${when(org.createdAt)}. Counts and settings only; no patient appears here.`} path={`/console/hospitals/${id}`} range={range} filters={filters} filterOptions={await filterOptions("hospital")} query={queryOf(q)}>
      <KpiGrid>
        {Object.entries(m.activity).map(([k, v]) => <Kpi key={k} label={k.replace(/([A-Z])/g, " $1").toLowerCase()} value={v.value} prev={v.prev} change={v.change} />)}
        <Kpi label="AI questions" value={m.ai.value} prev={m.ai.prev} change={m.ai.change} />
        <Kpi label="AI cost" value={m.ai.sum} unit="usd" />
        <Kpi testId="mfa-progress" label="Authenticator (required roles)" value={`${enrolled} of ${required.length}` as never} />
      </KpiGrid>
      <div className={grid2}>
        <MetricChart title="OPD visits per day" points={m.activitySeries} kind="bar" />
        <MetricChart title="Staff active per week" points={staffWeekly} kind="bar" />
        <Card title="AI by mode"><Breakdown caption="AI by mode" dim="Mode" data={m.aiByMode} unit="usd" /></Card>
        <Card title="Onboarding">
          <p className="mb-2 text-sm">Stage: <strong>{lead?.stage.toLowerCase().replace("_", " ") ?? "not in the pipeline"}</strong></p>
          <Table caption="Stage history" columns={["When", "From", "To"]} rows={(lead?.events ?? []).map((e) => [when(e.at), e.fromStage ?? "—", e.toStage])} empty="No stage changes." />
        </Card>
        <Card title="Staff by role"><Table caption="Staff by role" columns={["Role", "Staff"]} rows={[...byRole].sort().map(([r, c]) => [r.toLowerCase().replace(/_/g, " "), c])} /></Card>
      </div>
      <Card title="AI token budget (the range's last day)"><Table caption="Token budget use" columns={["Facility", "Tokens used", "Daily budget", "Share"]} rows={budgets.map((b) => [b.facility, typeof b.used === "number" ? b.used.toLocaleString("en-IN") : b.used, b.budget.toLocaleString("en-IN"), b.share])} empty="No AI use that day." /></Card>
      <Card title="Facilities: AI, offline wards">
        <Table caption="Facilities" columns={["Facility", "City, state", "Status", "AI", "Offline wards", ""]} rows={org.facilities.map((f) => [f.name, [f.city, f.stateName].filter(Boolean).join(", ") || "—", f.status.toLowerCase(), f.aiSwitch?.enabled === false ? "off" : "on", `${f.wards.filter((w) => w.offlineEnabled).length} of ${f.wards.length}`,
          change ? <ConsoleAction key={f.id} op="facility.ai" label={f.aiSwitch?.enabled === false ? "Turn AI back on" : "Turn AI off"} danger={f.aiSwitch?.enabled !== false} fixed={{ facilityId: f.id, enabled: f.aiSwitch?.enabled === false }} fields={[REASON]} /> : "—"])} />
      </Card>
      <div className={grid2}>
        <Card title="Integrations"><Table caption="Integrations" columns={["Facility", "System", "Environment", "Status"]} rows={integrations.map((i) => [org.facilities.find((f) => f.id === i.facilityId)?.name ?? i.facilityId, i.system, i.environment.toLowerCase(), `${i.status.toLowerCase().replace("_", " ")}${i.enabled ? " · enabled" : ""}`])} empty="None configured." /></Card>
        <Card title="Knowledge documents"><Table caption="Knowledge documents" columns={["", "Count"]} rows={[["documents", knowledge], ["versions waiting for approval", pendingKnowledge], ["ingestion failures", failedKnowledge]]} /></Card>
        <Card title="Support tickets"><Table caption="Tickets" columns={["Opened", "Subject", "Status"]} rows={tickets.map((t) => [when(t.openedAt), t.subject, t.status.toLowerCase()])} empty="None." /></Card>
        <Card title="Console actions on this hospital"><Table caption="Audit trail" columns={["When", "Action", "By role", "Outcome"]} rows={audit.map((a) => [when(a.at), a.action, a.actorRole ?? "system", a.outcome])} empty="None yet." /></Card>
      </div>
      <Card title="Team notes">
        {support ? <ConsoleAction op="hospital.note" label="Add a note" fixed={{ organizationId: id }} fields={[{ name: "text", label: "Note (no patient details)" }]} /> : null}
        <Table caption="Notes" columns={["When", "Note"]} rows={notes.map((n) => [when(n.at), n.text])} empty="No notes." />
      </Card>
    </MetricsScreen>
  );
}
