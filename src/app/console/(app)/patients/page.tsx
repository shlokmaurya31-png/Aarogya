import { consoleOrRedirect } from "@/lib/platform/page";
import { may } from "@/lib/platform/access";
import { Page } from "@/components/console/ui";
import { PatientLookup } from "@/components/console/PatientLookup";

export default async function Patients() {
  const me = await consoleOrRedirect();
  return (
    <Page title="Patient accounts (support)" intro="Look up one account by its exact person id or full phone number. Every lookup needs a reason and is recorded. Only account status is shown: never a record, upload, result, note, AI question or consent.">
      {may(me.role, "SUPPORT") ? <PatientLookup /> : <p className="text-sm text-slate-700">Patient support needs the support role.</p>}
    </Page>
  );
}
