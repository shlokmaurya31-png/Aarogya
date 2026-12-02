import { consoleOrRedirect } from "@/lib/platform/page";
import { may } from "@/lib/platform/access";
import { Card, Page, Table, when, yesNo } from "@/components/console/ui";
import { ConsoleAction, CODE, REASON } from "@/components/console/ConsoleAction";
import { switchesAndSettings } from "@/lib/platform/views";

const LABEL: Record<string, string> = { AI_PAUSED: "Global AI kill switch (AI paused)", MAINTENANCE: "Maintenance mode", REAL_DATA: "Real-data switch (console key)", PHI_ANTHROPIC: "PHI to Anthropic (console key)", PHI_VOYAGE: "PHI to Voyage (console key)" };

export default async function Switches() {
  const me = await consoleOrRedirect();
  const s = await switchesAndSettings();
  const change = may(me.role, "CHANGE"), approve = may(me.role, "APPROVE");
  return (
    <Page title="Switches and settings" intro="Pausing AI and maintenance act at once. Turning on real data, a PHI flag, a language, external knowledge, clinical sign-off, or resuming AI needs two people. Data switches need their environment variable too.">
      <Table caption="Switches" columns={["Switch", "Console", "Environment", ""]} rows={s.switches.map((w) => [LABEL[w.key] ?? w.key, w.console ? "On" : "Off", w.env === null ? "—" : w.env ? "On" : "Off",
        <div key={w.key} className="space-y-2">
          {w.key === "AI_PAUSED" && !w.console && change ? <ConsoleAction op="ai.pause" label="Pause all AI now" danger fields={[REASON]} /> : null}
          {w.key === "AI_PAUSED" && w.console && approve ? <ConsoleAction op="dangerous.request" label="Request resume" fixed={{ kind: "AI_RESUME" }} fields={[REASON, CODE]} /> : null}
          {w.key === "MAINTENANCE" && change ? <ConsoleAction op="maintenance" label={w.console ? "End maintenance" : "Start maintenance"} danger={!w.console} fixed={{ on: !w.console }} fields={[REASON]} /> : null}
          {["REAL_DATA", "PHI_ANTHROPIC", "PHI_VOYAGE"].includes(w.key) && !w.console && approve ? <ConsoleAction op="dangerous.request" label="Request on" danger fixed={{ kind: `${w.key}_ON` }} fields={[REASON, CODE]} /> : null}
          {["REAL_DATA", "PHI_ANTHROPIC", "PHI_VOYAGE"].includes(w.key) && w.console && change ? <ConsoleAction op="switch.off" label="Turn off now" fixed={{ key: w.key }} fields={[REASON]} /> : null}
        </div>])} />
      <Card title="AI languages">
        <Table caption="Language switches" columns={["Language", "On", "Evaluation"]} rows={s.languages.map((l) => [l.language, yesNo(l.enabled), l.evaluationId ?? "—"])} empty="Only English is on." />
        {approve ? <div className="mt-3"><ConsoleAction op="dangerous.request" label="Request a language on" danger fixed={{ kind: "LANGUAGE_ON" }} fields={[{ name: "params.language", label: "Language code" }, { name: "params.evaluationId", label: "Linked evaluation id" }, REASON, CODE]} /></div> : null}
      </Card>
      <Card title="Clinical sign-off (offline mode)">
        <Table caption="Clinical sign-offs" columns={["Scope", "Signed off", "Revoked", ""]} rows={s.signOffs.map((x) => [x.scope, when(x.signedOffAt), when(x.revokedAt),
          !x.revokedAt && approve ? <ConsoleAction key={x.id} op="dangerous.request" label="Request revoke" danger fixed={{ kind: "CLINICAL_SIGNOFF_REVOKE", params: { signOffId: x.id } }} fields={[{ name: "params.revokeReason", label: "Revoke reason" }, REASON, CODE]} /> : "—"])} empty="None recorded." />
        {approve ? <div className="mt-3"><ConsoleAction op="dangerous.request" label="Request sign-off" danger fixed={{ kind: "CLINICAL_SIGNOFF_RECORD" }} fields={[{ name: "params.advisorName", label: "Advisor" }, { name: "params.reference", label: "Reference" }, { name: "params.signedOffAt", label: "Signed (YYYY-MM-DD)" }, REASON, CODE]} /></div> : null}
      </Card>
      <Card title="External knowledge by organisation"><Table caption="External knowledge" columns={["Organisation", "Allowed"]} rows={s.externalKnowledge.map((e) => [e.organizationId ?? "—", e.value])} empty="No organisation allows it." /></Card>
      <Card title="Environment"><Table caption="Settings" columns={["Setting", "Value"]} rows={s.settings.map((x) => [x.key, x.value ?? "not set"])} />
        <div className="mt-3"><Table caption="Secrets" columns={["Secret", "Set"]} rows={s.secrets.map((x) => [x.key, x.set ? "set" : "not set"])} /></div></Card>
    </Page>
  );
}
