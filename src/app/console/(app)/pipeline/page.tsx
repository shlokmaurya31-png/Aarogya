import { consoleOrRedirect } from "@/lib/platform/page";
import { may } from "@/lib/platform/access";
import { prisma } from "@/lib/db";
import { Card, Page, Table, when } from "@/components/console/ui";
import { ConsoleAction } from "@/components/console/ConsoleAction";
import { LEAD_STAGES, ONBOARDING_CHECKLIST } from "@/lib/platform/console2";

/** Console 2 (§14 c): the hospital pipeline: a board by stage and a list; live only with the onboarding checklist done. */
export default async function Pipeline({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const me = await consoleOrRedirect();
  const view = (await searchParams).view === "list" ? "list" : "board";
  const leads = await prisma.platformLead.findMany({ orderBy: [{ dueAt: "asc" }, { updatedAt: "desc" }], select: { id: true, name: true, city: true, stateName: true, stage: true, nextStep: true, dueAt: true, organizationId: true, checklist: true, events: { orderBy: { at: "desc" }, take: 1, select: { at: true } } } });
  const change = may(me.role, "CHANGE");
  const done = (c: unknown) => ONBOARDING_CHECKLIST.filter((k) => (c as Record<string, boolean>)[k]).length;
  const edit = (l: (typeof leads)[number]) => change ? (
    <ConsoleAction key={l.id} op="lead.update" label="Update" fixed={{ id: l.id }} fields={[
      { name: "stage", label: "Stage", type: "select", required: false, options: [l.stage, ...LEAD_STAGES.filter((s) => s !== l.stage)] },
      { name: "nextStep", label: "Next step", required: false }, { name: "dueAt", label: "Due (YYYY-MM-DD)", required: false },
      ...ONBOARDING_CHECKLIST.map((k) => ({ name: `cl_${k}`, label: k.replace(/([A-Z])/g, " $1").toLowerCase(), type: "select" as const, required: false, options: [(l.checklist as Record<string, boolean>)[k] ? "yes" : "no", (l.checklist as Record<string, boolean>)[k] ? "no" : "yes"] })),
      { name: "note", label: "Note on the change", required: false },
    ]} />
  ) : null;
  return (
    <Page title="Hospital pipeline" intro="Lead → contacted → demo → pilot agreed → onboarding → live (only with the onboarding checklist complete) → paused or churned. Hospital-side business contacts only.">
      <nav className="flex gap-2 text-sm" aria-label="Pipeline view"><a href="?view=board" aria-current={view === "board" ? "page" : undefined} className="underline">Board</a><a href="?view=list" aria-current={view === "list" ? "page" : undefined} className="underline">List</a></nav>
      {change ? <Card title="New lead"><ConsoleAction op="lead.create" label="Add lead" fields={[{ name: "name", label: "Hospital" }, { name: "city", label: "City", required: false }, { name: "state", label: "State", required: false }, { name: "nextStep", label: "Next step", required: false }]} /></Card> : null}
      {view === "board" ? (
        <div className="grid gap-3 overflow-x-auto md:grid-cols-4 xl:grid-cols-8" data-testid="pipeline-board">
          {LEAD_STAGES.map((s) => (
            <section key={s} aria-label={s} className="min-w-44 rounded-lg border border-slate-200 bg-slate-50 p-2 dark:border-slate-700 dark:bg-slate-900">
              <h2 className="mb-2 text-xs font-semibold uppercase text-slate-600 dark:text-slate-300">{s.toLowerCase().replace("_", " ")} ({leads.filter((l) => l.stage === s).length})</h2>
              {leads.filter((l) => l.stage === s).map((l) => (
                <article key={l.id} id={l.id} data-testid={`lead-${l.name}`} className="mb-2 rounded border border-slate-200 bg-white p-2 text-sm dark:border-slate-700 dark:bg-slate-800">
                  <p className="font-medium">{l.organizationId ? <a href={`/console/hospitals/${l.organizationId}`} className="underline">{l.name}</a> : l.name}</p>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{[l.city, l.stateName].filter(Boolean).join(", ")}{l.nextStep ? ` · next: ${l.nextStep}` : ""}{l.dueAt ? ` · due ${l.dueAt.toISOString().slice(0, 10)}` : ""}</p>
                  <p className="text-xs">checklist {done(l.checklist)}/{ONBOARDING_CHECKLIST.length}</p>
                  {edit(l)}
                </article>
              ))}
            </section>
          ))}
        </div>
      ) : (
        <Table caption="Leads" columns={["Hospital", "Stage", "Next step", "Due", "Checklist", "Last change", ""]} rows={leads.map((l) => [l.name, l.stage.toLowerCase().replace("_", " "), l.nextStep ?? "—", l.dueAt ? l.dueAt.toISOString().slice(0, 10) : "—", `${done(l.checklist)}/${ONBOARDING_CHECKLIST.length}`, when(l.events[0]?.at), edit(l) ?? "—"])} empty="No leads yet." />
      )}
    </Page>
  );
}
