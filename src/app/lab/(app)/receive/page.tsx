import { ReceiveScreen } from "@/components/lab/LabPilot";

/** Receive samples by their barcode (the camera is allowed on this page only: src/lib/security/devicePolicy.ts). */
export default function Page() {
  return <ReceiveScreen />;
}
