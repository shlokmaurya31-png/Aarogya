import { consoleOrRedirect } from "@/lib/platform/page";
import { may } from "@/lib/platform/access";
import { Card, Page, Table, yesNo } from "@/components/console/ui";
import { ConsoleAction, CODE, REASON } from "@/components/console/ConsoleAction";
import { people } from "@/lib/platform/views";

export default async function People() {
  const me = await consoleOrRedirect();
  const p = await people();
  const support = may(me.role, "SUPPORT"), change = may(me.role, "CHANGE"), approve = may(me.role, "APPROVE");
  return (
    <Page title="Staff and platform users" intro="Hospital admin accounts (the console never sees what they see) and the console's own members.">
      <Card title="Hospital admin accounts">
        <Table caption="Hospital admins" columns={["Name", "Email", "Locked", "Authenticator", ""]} rows={p.hospitalAdmins.map((a) => [a.displayName, a.email, yesNo(a.locked), yesNo(a.mfa),
          support ? <div key={a.id} className="space-y-2">
            <ConsoleAction op="hospitalAdmin.lock" label={a.locked ? "Unlock" : "Lock"} fixed={{ userId: a.id, locked: !a.locked }} fields={[REASON]} />
            {a.mfa ? <ConsoleAction op="hospitalAdmin.mfaReset" label="Reset authenticator" fixed={{ userId: a.id }} fields={[REASON]} /> : null}
          </div> : "—"])} />
      </Card>
      <Card title="Console members">
        <Table caption="Console members" columns={["Name", "Email", "Role", "Authenticator", "Status", ""]} rows={p.members.map((m) => [m.displayName, m.email, m.role, yesNo(m.mfa), m.removed ? "Removed" : m.locked ? "Locked" : "Active",
          m.removed ? "—" : m.role === "PLATFORM_OWNER" || m.role === "PLATFORM_ADMIN"
            ? (approve ? <ConsoleAction key={m.id} op="dangerous.request" label="Request removal" danger fixed={{ kind: "MEMBER_REMOVE_PRIVILEGED", params: { memberId: m.id } }} fields={[REASON, CODE]} /> : "—")
            : (change ? <ConsoleAction key={m.id} op="member.remove" label="Remove" fixed={{ memberId: m.id }} /> : "—")])} />
        {change ? <div className="mt-4 space-y-3">
          <ConsoleAction op="member.add" label="Add support or viewer" fields={[{ name: "email", label: "Platform account email" }, { name: "role", label: "Role", type: "select", options: ["PLATFORM_SUPPORT", "PLATFORM_VIEWER"] }]} />
          {approve ? <ConsoleAction op="dangerous.request" label="Request owner or admin" danger fields={[{ name: "params.userId", label: "Platform account id" }, { name: "params.role", label: "Role", type: "select", options: ["PLATFORM_ADMIN", "PLATFORM_OWNER"] }, REASON, CODE]} fixed={{ kind: "MEMBER_GRANT_PRIVILEGED" }} /> : null}
        </div> : null}
      </Card>
    </Page>
  );
}
