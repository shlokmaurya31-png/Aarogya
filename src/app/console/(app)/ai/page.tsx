import { consoleOrRedirect } from "@/lib/platform/page";
import { Card, Page, Table, money, when } from "@/components/console/ui";
import { aiView } from "@/lib/platform/views";

export default async function Ai() {
  await consoleOrRedirect();
  const a = await aiView();
  return (
    <Page title="AI" intro="Usage and cost this month, the evaluation history, and knowledge ingestion failures (metadata only).">
      <Card title="By organisation and facility"><Table caption="AI by facility" columns={["Organisation", "Facility", "Requests", "Tokens", "Cost"]} rows={a.byFacility.map((r) => [r.organizationId ?? "—", r.facilityId ?? "—", r.requests, r.tokens, money(r.costUsd)])} /></Card>
      <Card title="By mode and model"><Table caption="AI by mode" columns={["Mode", "Model", "Provider", "Requests", "Cost"]} rows={a.byMode.map((r) => [r.mode, r.model, r.provider ?? "—", r.requests, money(r.costUsd)])} /></Card>
      <Card title="Evaluation history (held-out runs)"><Table caption="Evaluations" columns={["Phase", "Split", "Commit", "Recall@8", "MRR", "Confidently wrong"]} rows={a.evaluations.map((e) => [String(e.phase), String(e.split ?? "default"), String(e.commit), String(e.recall8), String(e.mrr), String(e.confidentlyWrong ?? "—")])} /></Card>
      <Card title="Knowledge ingestion failures"><Table caption="Ingestion failures" columns={["Version", "Organisation", "Attempts", "When"]} rows={a.knowledgeFailures.map((f) => [f.versionId, f.organizationId, f.attempts, when(f.at)])} empty="None." /></Card>
    </Page>
  );
}
