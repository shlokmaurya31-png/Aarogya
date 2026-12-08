import { describe, expect, it } from "vitest";
import { DEVICE_SCREENS, permissionsPolicy, policyMatches } from "./devicePolicy";

describe("the Permissions-Policy", () => {
  it("allows nothing by default and exactly the listed feature on a listed screen", () => {
    expect(permissionsPolicy()).toBe("camera=(), geolocation=(), microphone=(self)");
    expect(permissionsPolicy(["geolocation"])).toBe("camera=(), geolocation=(self), microphone=(self)");
    expect(policyMatches(permissionsPolicy())).toBe(true);
    expect(policyMatches(permissionsPolicy(["geolocation"]), ["geolocation"])).toBe(true);
  });
  it("refuses a screen that allows more than it should, or a missing header", () => {
    expect(policyMatches(permissionsPolicy(["geolocation"]))).toBe(false);
    expect(policyMatches(permissionsPolicy(["camera", "geolocation"]), ["geolocation"])).toBe(false);
    expect(policyMatches("camera=*, geolocation=()")).toBe(false);
    expect(policyMatches(null)).toBe(false);
  });
  it("lists each device screen with the one feature it needs", () => {
    expect(DEVICE_SCREENS["/clinic/setup"]).toEqual(["geolocation"]);
    expect(DEVICE_SCREENS["/lab/receive"]).toEqual(["camera"]);
    expect(policyMatches(permissionsPolicy(["camera"]), ["camera"])).toBe(true);
    expect(policyMatches(permissionsPolicy(["camera"]))).toBe(false);
  });
});
