import { consoleOrRedirect } from "@/lib/platform/page";
import { may } from "@/lib/platform/access";
import { prisma } from "@/lib/db";
import { Page, Stats, Table, when } from "@/components/console/ui";
import { DemoReset } from "@/components/console/DemoReset";
import { pilotMetrics } from "@/lib/platform/pilotMetrics";

/**
 * Clinic pilot (f): the pilot's numbers (aggregates, the demo left out, anything under five shown as "<5"), the demo
 * clinic (reset by platform staff), and what clinics have said through "Send feedback" (also in Support).
 */
export default async function Pilot() {
  const me = await consoleOrRedirect();
  const m = await pilotMetrics();
  const demo = await prisma.organization.findMany({ where: { demo: true }, orderBy: { createdAt: "desc" }, take: 1, select: { id: true, createdAt: true } });
  const feedback = await prisma.clinicFeedback.findMany({ orderBy: { createdAt: "desc" }, take: 50, select: { id: true, ticketId: true, facilityId: true, text: true, screenshot: true, screenshotType: true, createdAt: true } });
  const places = await prisma.facility.findMany({ where: { id: { in: feedback.map((f) => f.facilityId) } }, select: { id: true, name: true } });
  return (
    <Page title="Clinic pilot" intro="Aggregates only; the demo clinic is left out; any figure built on fewer than five clinics, doctors or patients shows as <5.">
      <Stats items={[
        { label: "Clinics set up", value: m.clinicsSetUp.value },
        { label: "Clinics active (7 days)", value: m.clinicsActive.value },
        { label: "Prescriptions per clinic per day (7 days)", value: m.prescriptionsPerClinicPerDay.value },
        { label: "Signup to first prescription (median hours)", value: m.signupToFirstPrescriptionHours.value },
        { label: "Lab orders (30 days)", value: m.labOrders30d.value },
        { label: "Patients who opened their prescription (30 days)", value: m.patientsOpenedPrescription30d.value },
        { label: "Doctors' weekly return rate", value: m.doctorsWeeklyReturn.value },
      ]} />
      <section className="mt-6">
        <h2 className="mb-2 text-base font-semibold">Demo clinic</h2>
        <p className="mb-2 text-sm text-cc-ink-2">{demo.length ? `Current demo made ${when(demo[0].createdAt)}.` : "No demo clinic yet."} Resetting makes a fresh one (synthetic patients, nothing sent, never listed) and retires the previous login.</p>
        {may(me.role, "CHANGE") ? <DemoReset /> : null}
      </section>
      <section className="mt-6">
        <Table caption="Feedback from clinics" columns={["Sent", "Clinic", "Feedback", "Screenshot (text masked)", "Ticket"]} rows={feedback.map((f) => [
          when(f.createdAt), places.find((p) => p.id === f.facilityId)?.name ?? "—", <span key="t" className="whitespace-pre-wrap">{f.text}</span>,
          // eslint-disable-next-line @next/next/no-img-element -- a stored data URL, not an optimisable asset
          f.screenshot ? <img key="s" alt="The clinic's screen when they sent this, its text masked" className="max-w-xs rounded border border-cc-line-strong" src={`data:${f.screenshotType ?? "image/jpeg"};base64,${Buffer.from(f.screenshot).toString("base64")}`} /> : "—",
          <a key="k" href="/console/support" className="underline">{f.ticketId}</a>,
        ])} empty="No feedback yet." />
      </section>
    </Page>
  );
}
