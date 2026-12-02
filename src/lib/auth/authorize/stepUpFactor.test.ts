import { describe, expect, it } from "vitest";
import { ACTION_POLICIES } from "./policies";

/** Decision 3d: which step-up rules ask for an authenticator code, and which keep sign-in recency. */
describe("decision 3d: the step-up factor per rule", () => {
  const stepUp = Object.entries(ACTION_POLICIES).filter(([, p]) => p.requireStepUp);
  const byFactor = (f: "AUTHENTICATOR" | "RECENT_SIGN_IN") => stepUp.filter(([, p]) => (p.stepUpFactor ?? "RECENT_SIGN_IN") === f).map(([k]) => k).sort();
  it("privilege changes and integration keys need the authenticator", () => {
    expect(byFactor("AUTHENTICATOR")).toEqual(["integration.approveProduction", "integration.configure", "integration.enable", "privilege.grant"]);
  });
  it("claims (and the rest) keep sign-in recency", () => {
    const recent = byFactor("RECENT_SIGN_IN");
    for (const k of ["claim.submit", "claim.dispatch", "claim.adjust"]) expect(recent).toContain(k);
    expect(recent).toEqual(["audit.read.platform", "claim.adjust", "claim.dispatch", "claim.submit", "exchange.authorize", "integration.exchange.retry", "integration.participant.verify"]);
  });
  it("the factor is only set where step-up is required", () => {
    expect(Object.entries(ACTION_POLICIES).filter(([, p]) => p.stepUpFactor && !p.requireStepUp)).toEqual([]);
  });
});
