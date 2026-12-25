import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { logError } from "@/lib/safeLog";

/**
 * WhatsApp delivery boundary (docs/MESSAGING_DESIGN.md §2, ADR 0003). Only the mock exists:
 *
 *   WHATSAPP_PROVIDER=mock   appended to .data/outbox/whatsapp.jsonl (gates, e2e, local development)
 *   unset                    NOT sent: { delivered: false, reason: "unconfigured" } (the caller falls back to SMS
 *                            once, if the patient opted into SMS)
 *   anything else            refused until a Business API provider is chosen, its templates are approved and its
 *                            host is on the outbound allow-list (src/lib/net/outbound.ts). A pre-launch item.
 *
 * The text is written to the outbox only (the patient's own message), never to a log.
 */
export type WhatsAppResult = { delivered: true } | { delivered: false; reason: "unconfigured" | "failed" };
export const WHATSAPP_OUTBOX_FILE = path.join(process.cwd(), ".data", "outbox", "whatsapp.jsonl");

export async function sendWhatsApp(to: string, template: string, text: string): Promise<WhatsAppResult> {
  const provider = process.env.WHATSAPP_PROVIDER;
  if (provider === "mock") {
    try {
      await mkdir(path.dirname(WHATSAPP_OUTBOX_FILE), { recursive: true });
      await appendFile(WHATSAPP_OUTBOX_FILE, JSON.stringify({ to, template, text, at: new Date().toISOString() }) + "\n");
      return { delivered: true };
    } catch (err) {
      logError("whatsapp.outbox", err);
      return { delivered: false, reason: "failed" };
    }
  }
  return { delivered: false, reason: "unconfigured" };
}
