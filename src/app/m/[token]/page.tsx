import type { Metadata } from "next";
import { MessageLinkPage } from "@/components/clinic/MessageLinkPage";

/** A link from a WhatsApp/SMS message. The page holds nothing until the patient taps "Open" (no preview leaks). */
export const metadata: Metadata = { title: "Aarogya", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function MessageLink({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <MessageLinkPage token={token} />;
}
