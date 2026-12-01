import { prisma } from "@/lib/db";
import { sendEmail } from "@/lib/email/send";
import { logError } from "@/lib/safeLog";

/**
 * RAG Phase 7b (OWASP ASVS V2.2.3): the account holder is told, by email, after any change to how they sign in: a
 * password changed or reset, an authenticator app added or removed, a session ended from another device. The message
 * names the change and when, and what to do if it wasn't them; never a password, code, secret, link token or address.
 * A failure to send never undoes or blocks the change (it is logged by kind only).
 */
export type CredentialChange = "PASSWORD_CHANGED" | "PASSWORD_RESET" | "MFA_ENABLED" | "MFA_DISABLED" | "SESSION_ENDED";

const WHAT: Record<CredentialChange, string> = {
  PASSWORD_CHANGED: "Your Aarogya password was changed.",
  PASSWORD_RESET: "Your Aarogya password was reset using a reset link.",
  MFA_ENABLED: "An authenticator app was added to your Aarogya account. Sign-in now asks for its code.",
  MFA_DISABLED: "The authenticator app was removed from your Aarogya account. Sign-in no longer asks for a code.",
  SESSION_ENDED: "A signed-in session on your Aarogya account was ended from your account settings.",
};

export function credentialNoticeText(change: CredentialChange, at: Date): { subject: string; text: string } {
  return {
    subject: "Aarogya: a change to how you sign in",
    text: `${WHAT[change]}\n\nWhen: ${at.toISOString().replace("T", " ").slice(0, 16)} UTC.\n\nIf this was you, there is nothing to do. If it wasn't, reset your password now from the sign-in page ("Forgot password") and contact your hospital's support desk.\n`,
  };
}

export async function notifyCredentialChange(userId: string, change: CredentialChange, at = new Date()): Promise<void> {
  try {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
    if (!user?.email) return;
    const r = await sendEmail({ to: user.email, ...credentialNoticeText(change, at) });
    if (!r.delivered && r.reason === "failed") logError("auth.credentialNotice", new Error("send failed"));
  } catch (err) {
    logError("auth.credentialNotice", err);
  }
}
