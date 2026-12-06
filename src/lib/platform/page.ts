import { notFound, redirect } from "next/navigation";
import { ConsoleError, requireConsole, type ConsoleActor, type ConsoleCapability } from "./access";

/** Platform console pages: the host, the member and the authenticator, checked on every page render. */
export async function consoleOrRedirect(cap: ConsoleCapability = "VIEW"): Promise<ConsoleActor> {
  try { return await requireConsole(cap); }
  catch (err) {
    if (!(err instanceof ConsoleError)) throw err;
    if (err.status === 404) notFound();
    if (err.code === "SIGN_IN") redirect("/console/login");
    if (err.code === "MFA_REQUIRED") redirect("/console/enrol");
    if (err.status === 403) notFound(); // a screen this role may not see: as if it weren't there
    throw err;
  }
}
