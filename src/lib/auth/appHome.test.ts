import { beforeEach, describe, expect, it, vi } from "vitest";

const db = { kinds: [] as string[], verified: false };
vi.mock("@/lib/db", () => ({
  prisma: {
    facilityMembership: { findMany: async () => db.kinds.map((kind) => ({ facility: { kind } })) },
    doctorProfile: { findUnique: async () => (db.verified ? { verificationStatus: "VERIFIED" } : null) },
  },
}));

const { appHomeFor } = await import("./appHome");

describe("where a facility user lands after sign-in", () => {
  beforeEach(() => { db.kinds = []; db.verified = false; });
  it("anyone at a hospital keeps the Hospital OS home", async () => {
    db.kinds = ["HOSPITAL", "CLINIC"];
    expect(await appHomeFor("u", "DOCTOR")).toBeNull();
    db.kinds = ["HOSPITAL"];
    expect(await appHomeFor("u", "NURSE")).toBeNull();
  });
  it("a clinic-only user lands on the clinic, a lab-only one on the lab", async () => {
    db.kinds = ["CLINIC"];
    expect(await appHomeFor("u", "DOCTOR")).toBe("/clinic");
    expect(await appHomeFor("u", "FRONT_DESK")).toBe("/clinic");
    db.kinds = ["LAB", "COLLECTION_CENTRE"];
    expect(await appHomeFor("u", "LAB_TECHNICIAN")).toBe("/lab");
    db.kinds = ["COLLECTION_CENTRE"];
    expect(await appHomeFor("u", "LAB_TECHNICIAN")).toBe("/lab/centre");
  });
  it("a verified doctor with no clinic yet lands on the clinic (its set-up); others keep their role's home", async () => {
    db.verified = true;
    expect(await appHomeFor("u", "DOCTOR")).toBe("/clinic");
    db.verified = false;
    expect(await appHomeFor("u", "DOCTOR")).toBeNull();
    expect(await appHomeFor("u", "PATIENT")).toBeNull();
    expect(await appHomeFor("u", "AAROGYA_ADMIN")).toBeNull();
  });
});
