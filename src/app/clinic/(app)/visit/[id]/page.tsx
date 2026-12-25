import { VisitScreen } from "@/components/clinic/VisitScreen";

/** Clinic first: one consultation (docs/CLINIC_DESIGN.md §2, §4, §5). */
export default async function ClinicVisitPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <VisitScreen encounterId={id} />;
}
