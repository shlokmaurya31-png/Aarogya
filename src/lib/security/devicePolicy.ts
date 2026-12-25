/**
 * Clinic pilot: the Permissions-Policy, one place. Everywhere: no camera, no geolocation, the microphone for the AI
 * assistant's voice input. A device feature is allowed for our own origin only on the screens that use it, and only
 * the feature that screen needs (the security-headers gate checks every page against this list):
 * - geolocation: the clinic's set-up ("Use my location" instead of typing coordinates).
 * - camera: the lab's sample receipt (scanning each label's barcode; a typed code always works too).
 * A policy belongs to the document, not the URL: a client-side navigation keeps the policy of the page it started on.
 * So a listed screen is always entered with a full page load (a plain link, or window.location), never a client
 * navigation: the sign-in sends a doctor with no clinic to it that way (src/app/login/page.tsx).
 */
export type DeviceFeature = "camera" | "geolocation";

export const DEVICE_SCREENS: Record<string, DeviceFeature[]> = {
  "/clinic/setup": ["geolocation"],
  "/lab/receive": ["camera"],
};

export function permissionsPolicy(allow: DeviceFeature[] = []): string {
  const f = (x: DeviceFeature) => `${x}=${allow.includes(x) ? "(self)" : "()"}`;
  return `${f("camera")}, ${f("geolocation")}, microphone=(self)`;
}

/** Does this header value allow exactly what the screen should, and nothing else? */
export function policyMatches(value: string | null, allow: DeviceFeature[] = []): boolean {
  if (!value) return false;
  return (["camera", "geolocation"] as DeviceFeature[]).every((x) => new RegExp(`(^|,\\s*)${x}=${allow.includes(x) ? "\\(self\\)" : "\\(\\)"}(,|$)`).test(value));
}
