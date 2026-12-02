"use client";
import { useRouter } from "next/navigation";

/** Decision 3b: dismiss the in-app reminder (the banner stays until the app is set up). */
export function DismissMfaReminder({ id }: { id: string }) {
  const router = useRouter();
  return (
    <button type="button" className="ml-2 underline" onClick={async () => { await fetch("/api/account/mfa-reminder", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) }); router.refresh(); }}>
      Dismiss reminder
    </button>
  );
}
