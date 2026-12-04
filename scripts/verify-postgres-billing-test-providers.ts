/**
 * Security wave 1 — the test billing providers are refused by a production server.
 *
 *   T1  a correctly signed FAKE webhook is refused (404), even with BILLING_TEST_PROVIDERS set: production never allows it
 *   T2  a NONE webhook is refused (404)
 *   T3  nothing was recorded for either (no BillingWebhookEvent row)
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { fakeSign } from "../src/lib/billing/provider/fake";
import { startServer } from "./lib/appServer";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}

async function main() {
  const tag = Date.now().toString(36);
  const payload = JSON.stringify({ id: `evt_gate_${tag}`, type: "payment.captured", providerPaymentRef: `pay_gate_${tag}`, paymentStatus: "succeeded" });
  const { base, child } = await startServer({ BILLING_TEST_PROVIDERS: "1" });
  try {
    const post = (p: string) => fetch(`${base}/api/hospital/enterprise/commercial/billing/webhooks/${p}`, { method: "POST", headers: { "content-type": "application/json", "x-aarogya-signature": fakeSign(payload) }, body: payload });
    const fake = await post("fake");
    report("T1: a signed FAKE webhook is refused by a production server", fake.status === 404, `status ${fake.status}`);
    const none = await post("none");
    report("T2: a NONE webhook is refused", none.status === 404, `status ${none.status}`);
    const rows = await prisma.billingWebhookEvent.count({ where: { externalEventId: { in: [`evt_gate_${tag}`, `rejected:${tag}`] } } });
    report("T3: nothing was recorded", rows === 0, `rows ${rows}`);
  } finally { child.kill(); }
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
