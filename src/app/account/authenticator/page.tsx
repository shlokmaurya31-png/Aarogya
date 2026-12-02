import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/getCurrentUser";
import { resolveLoginDestination } from "@/lib/auth/roleDestination";
import { AuthenticatorSetup } from "@/components/auth/AuthenticatorSetup";

/** Decision 3b: set up your authenticator app while signed in (the banner links here). */
export default async function AuthenticatorPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return <AuthenticatorSetup backHref={resolveLoginDestination(user.role)} />;
}
