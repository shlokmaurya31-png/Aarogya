import { consoleOrRedirect } from "@/lib/platform/page";
import { listPasskeys, RECOMMENDED_KEYS } from "@/lib/platform/passkeys";
import { otherApprovers, may } from "@/lib/platform/access";
import { PasskeyManager } from "@/components/console/PasskeyManager";
import { Badge, PageHeader, Section } from "@/components/console/ds";

/** Command centre §16.3: one's own passkeys and security keys, and which control mode the console is in. */
export default async function SecurityKeys() {
  const me = await consoleOrRedirect();
  const [keys, others] = await Promise.all([listPasskeys(me.userId), otherApprovers(me.userId)]);
  const single = may(me.role, "APPROVE") && others.length === 0;
  return (
    <div className="space-y-5">
      <PageHeader title="Security keys" intro="Passkeys and hardware security keys: a second step-up factor beside your authenticator app. In single-owner mode the dangerous actions need one, plus a fresh code and a 1-hour wait." />
      <Section title="Control mode" testId="control-mode">
        <p className="text-sm text-cc-ink">
          {single ? <><Badge tone="warn">Single-owner mode</Badge> <span className="ml-1">You are the only owner or admin. Turning on real data, PHI, external knowledge or a language; clinical sign-off; suspending or offboarding a hospital; resuming AI; and changing owners or admins each need your passkey, a fresh authenticator code and a 1-hour wait (you are emailed, and can cancel). Everything else is instant.</span></>
            : <><Badge tone="good">Two-person rule</Badge> <span className="ml-1">{others.length} other owner{others.length === 1 ? "" : "s"} or admin{others.length === 1 ? "" : "s"} can approve: every dangerous action needs a second person.</span></>}
        </p>
      </Section>
      <Section title="Your keys" description={`At least ${RECOMMENDED_KEYS} recommended: one you carry, one kept somewhere safe (RUNBOOK §10).`}>
        {may(me.role, "APPROVE") && keys.length < RECOMMENDED_KEYS ? <p role="note" className="mb-3 rounded-md bg-cc-warn-tint px-3 py-2 text-sm text-cc-warn" data-testid="keys-warning">{keys.length === 0 ? "You have no key yet." : "You have one key: add a second so losing one doesn't lock you out of dangerous actions."}</p> : null}
        <PasskeyManager keys={keys.map((k) => ({ id: k.id, name: k.name, createdAt: k.createdAt.toISOString(), lastUsedAt: k.lastUsedAt?.toISOString() ?? null }))} canHold={may(me.role, "APPROVE")} />
      </Section>
    </div>
  );
}
