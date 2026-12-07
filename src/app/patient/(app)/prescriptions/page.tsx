import { PrescriptionsScreen } from "@/components/patient-portal/PersonExperience";

/** Every prescription: the person's own, or (?member=) a family member's they may see. */
export default async function PrescriptionsPage({ searchParams }: { searchParams: Promise<{ member?: string }> }) {
  const { member } = await searchParams;
  return <PrescriptionsScreen member={member ?? null} />;
}
