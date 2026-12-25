"use client";

/**
 * Command centre §16.3, browser side: the server's options (base64url strings) become the ArrayBuffers WebAuthn
 * wants, and the authenticator's answer goes back as base64url strings. Nothing here is a secret: the private key
 * never leaves the authenticator.
 */
const toBuf = (s: string) => { const b = atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")); return Uint8Array.from(b, (c) => c.charCodeAt(0)).buffer; };
const toStr = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

type Cred = { type: string; id: string; transports?: string[] };
export async function createPasskey(o: { challenge: string; rp: { id: string; name: string }; user: { id: string; name: string; displayName: string }; pubKeyCredParams: { type: string; alg: number }[]; authenticatorSelection: AuthenticatorSelectionCriteria; attestation: string; timeout: number; excludeCredentials: Cred[] }) {
  const cred = (await navigator.credentials.create({ publicKey: {
    ...o, challenge: toBuf(o.challenge), user: { ...o.user, id: toBuf(o.user.id) },
    pubKeyCredParams: o.pubKeyCredParams as PublicKeyCredentialParameters[], attestation: o.attestation as AttestationConveyancePreference,
    excludeCredentials: o.excludeCredentials.map((c) => ({ type: "public-key" as const, id: toBuf(c.id), transports: c.transports as AuthenticatorTransport[] })),
  } })) as PublicKeyCredential | null;
  if (!cred) throw new Error("cancelled");
  const r = cred.response as AuthenticatorAttestationResponse;
  return { clientDataJSON: toStr(r.clientDataJSON), attestationObject: toStr(r.attestationObject), transports: typeof r.getTransports === "function" ? r.getTransports() : [] };
}

export async function getAssertion(o: { challenge: string; rpId: string; userVerification: string; timeout: number; allowCredentials: Cred[] }) {
  const cred = (await navigator.credentials.get({ publicKey: {
    challenge: toBuf(o.challenge), rpId: o.rpId, userVerification: o.userVerification as UserVerificationRequirement, timeout: o.timeout,
    allowCredentials: o.allowCredentials.map((c) => ({ type: "public-key" as const, id: toBuf(c.id), transports: c.transports as AuthenticatorTransport[] })),
  } })) as PublicKeyCredential | null;
  if (!cred) throw new Error("cancelled");
  const r = cred.response as AuthenticatorAssertionResponse;
  return { credentialId: toStr(cred.rawId), clientDataJSON: toStr(r.clientDataJSON), authenticatorData: toStr(r.authenticatorData), signature: toStr(r.signature) };
}

export async function act(body: Record<string, unknown>): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const r = await fetch("/api/console/act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
}
