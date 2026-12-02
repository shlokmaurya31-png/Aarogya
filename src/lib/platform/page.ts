import { notFound, redirect } from "next/navigation";
import { ConsoleError, requireConsole, type ConsoleActor } from "./access";

/** Platform console pages: the host, the member and the authenticator, checked on every page render. */
export async function consoleOrRedirect(): Promise<ConsoleActor> {
  try { return await requireConsole("VIEW"); }
  catch (err) {
    if (!(err instanceof ConsoleError)) throw err;
    if (err.status === 404) notFound();
    if (err.code === "SIGN_IN") redirect("/console/login");
    if (err.code === "MFA_REQUIRED") redirect("/console/enrol");
    throw err;
  }
}
