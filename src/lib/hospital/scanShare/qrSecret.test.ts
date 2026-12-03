import { afterEach, describe, expect, it, vi } from "vitest";
import { qrSignature } from "./service";

/** The Scan-and-Share QR signature needs its own secret in production: no built-in fallback. */
describe("Scan-and-Share QR secret", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("refuses to sign in production without SCAN_SHARE_QR_SECRET", () => {
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("SCAN_SHARE_QR_SECRET", ""); vi.stubEnv("SESSION_SECRET", "");
    expect(() => qrSignature("hip-1", "OPD-1")).toThrow();
  });
  it("refuses on a Vercel production deployment too", () => {
    vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("SCAN_SHARE_QR_SECRET", ""); vi.stubEnv("SESSION_SECRET", "");
    expect(() => qrSignature("hip-1", "OPD-1")).toThrow();
  });
  it("signs with the configured secret, and differently from the development default", () => {
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("SCAN_SHARE_QR_SECRET", "a-real-length-secret-for-qr-codes-xyz");
    const real = qrSignature("hip-1", "OPD-1");
    vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("SCAN_SHARE_QR_SECRET", "");
    expect(real).not.toBe(qrSignature("hip-1", "OPD-1"));
  });
});
