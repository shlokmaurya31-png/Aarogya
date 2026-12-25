import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Security wave 2: every API route family is covered by an object-level authorisation sweep, or listed here with why
 * not. A new top-level family fails this test until it is placed.
 */
const ROOT = path.resolve(__dirname, "..", "..");
const SWEPT: Record<string, string> = {
  hospital: "scripts/verify-postgres-tenancy-sweep.ts (every hospital route, every role, two facilities and a third organisation)",
  patient: "scripts/verify-postgres-patient-route-sweep.ts (every patient route, another person's objects)",
  account: "scripts/verify-postgres-patient-route-sweep.ts (the signed-in account's own phones, sessions and factors)",
  lab: "scripts/verify-postgres-lab-tenancy.ts (every lab route, every lab role, two labs, a clinic doctor and a hospital doctor)",
  clinic: "scripts/verify-postgres-clinic-tenancy.ts (every clinic route, every clinic role, two clinics, a solo doctor at both, a hospital and a lab)",
};
const OTHERWISE: Record<string, string> = {
  "scholar-auth": "sign-in, the second factor, enrolment and sign-out: no object ids (verify-postgres-auth-asvs, mfa gates)",
  auth: "email verification by signed token only (verify-postgres-registration-neutral)",
  "admin-auth": "the platform admin's sign-in step (verify-postgres-platform-console)",
  console: "the platform console: role capabilities per op (verify-postgres-platform-console, d10, single-owner, break-glass)",
  ai: "AI answers through the record gateway and the access resolver (verify-postgres-rag-leaks, ai-never-writes, person-leaks)",
  chat: "the assistant through the same gateway (verify-postgres-platform-admin-clinical, rag-leaks)",
  student: "the Scholar app's own accounts and cases: no patient data",
  educator: "the Scholar app's cohorts: no patient data",
  doctor: "a signed-in doctor's own directory profile and bookings (verify-postgres-doctor-directory)",
  doctors: "the public directory: listed profiles only",
  admin: "Scholar admin review of student verification: no patient data",
  storage: "download links by signed, short-lived token only (verify-postgres-key-rotation K4)",
  payments: "payment gateway webhooks: signature-checked, provider-scoped (verify-postgres-billing-test-providers)",
  cron: "the background tick: CRON_SECRET only",
  claim: "a household claim by code (verify-postgres-household-code-attempts)",
  m: "a message link by its token only: one prescription, 3 opens, 24 hours (verify-postgres-message-links)",
  me: "the signed-in person's own messaging choices: no object ids (verify-postgres-message-links)",
};

describe("every API route family is under an authorisation sweep or listed with a reason", () => {
  const families = readdirSync(path.join(ROOT, "src/app/api"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  it("places every family", () => {
    expect(families.filter((f) => !SWEPT[f] && !OTHERWISE[f])).toEqual([]);
  });
  it("the sweeps it names exist and walk the file system (a new route is swept without being added)", () => {
    for (const g of ["scripts/verify-postgres-tenancy-sweep.ts", "scripts/verify-postgres-patient-route-sweep.ts", "scripts/verify-postgres-clinic-tenancy.ts", "scripts/verify-postgres-lab-tenancy.ts"]) {
      expect(readFileSync(path.join(ROOT, g), "utf8")).toMatch(/readdirSync/);
    }
  });
});
