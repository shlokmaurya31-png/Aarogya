import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS } from "./permissions";
import { mfaRequirement } from "./mfaPolicy";

/** Platform staff read no clinical data; platform and hospital admins enrol an authenticator before their first session. */
const CLINICAL_READS = ["patient:read", "clinical:chart:read", "encounter:read", "insurance:claim:review", "quality:incident:read", "billing:view", "hospital:command-center:view"];

describe("platform admin and clinical data", () => {
  it("AAROGYA_ADMIN holds no clinical read permission", () => {
    expect(CLINICAL_READS.filter((p) => (ROLE_PERMISSIONS.AAROGYA_ADMIN as readonly string[]).includes(p))).toEqual([]);
  });
});

describe("no MFA grace for administrators", () => {
  const now = new Date("2026-12-01T00:00:00Z");
  for (const role of ["AAROGYA_ADMIN", "HOSPITAL_ADMIN"] as const) {
    it(`${role} without an authenticator must enrol now (no grace period)`, () => {
      expect(mfaRequirement({ role, mfaEnabledAt: null, mfaRequiredSince: null }, now).kind).toBe("ENROL_NOW");
      expect(mfaRequirement({ role, mfaEnabledAt: null, mfaRequiredSince: now }, now).kind).toBe("ENROL_NOW");
    });
  }
  it("a doctor keeps the 14-day window", () => {
    expect(mfaRequirement({ role: "DOCTOR", mfaEnabledAt: null, mfaRequiredSince: now }, now).kind).toBe("GRACE");
  });
});
