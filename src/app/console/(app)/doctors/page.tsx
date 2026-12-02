import { consoleOrRedirect } from "@/lib/platform/page";
import { may } from "@/lib/platform/access";
import { Page, Stats, Table, when } from "@/components/console/ui";
import { ConsoleAction } from "@/components/console/ConsoleAction";
import { doctorQueue } from "@/lib/platform/views";

const REASONS = ["REGISTRATION_NOT_FOUND", "NAME_MISMATCH", "DOCUMENT_UNREADABLE", "DOCUMENT_INVALID", "COUNCIL_MISMATCH", "OTHER"];

export default async function Doctors() {
  const me = await consoleOrRedirect();
  const d = await doctorQueue();
  return (
    <Page title="Doctors" intro="The verification queue from the doctor network: approve, or reject with a reason.">
      <Stats items={Object.entries(d.directory).map(([k, v]) => ({ label: k, value: v }))} />
      <Table caption="Verification queue" columns={["Doctor", "Registration", "Case", "Due", ""]} rows={d.cases.map((c) => [c.doctorName, c.registration, c.status, when(c.dueAt),
        may(me.role, "SUPPORT") ? <div key={c.id} className="space-y-2">
          <ConsoleAction op="doctor.decide" label="Approve" fixed={{ caseId: c.id, decision: "APPROVE" }} fields={[{ name: "registrationYear", label: "Registered since (year)" }]} />
          <ConsoleAction op="doctor.decide" label="Reject" danger fixed={{ caseId: c.id, decision: "REJECT" }} fields={[{ name: "reasonCode", label: "Reason", type: "select", options: REASONS }]} />
        </div> : "—"])} empty="No cases waiting." />
    </Page>
  );
}
