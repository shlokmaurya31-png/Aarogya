import { getCurrentUser } from "@/lib/auth/getCurrentUser";
import { AccessionScreen } from "@/components/lab/LabScreens";

/** One accession on the bench. Only the pathologist (a DOCTOR at the lab) sees the release step; the API enforces it. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, user] = await Promise.all([params, getCurrentUser()]);
  return <AccessionScreen id={id} pathologist={user?.role === "DOCTOR"} />;
}
