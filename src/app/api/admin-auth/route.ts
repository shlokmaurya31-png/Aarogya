import { limitRoute, SIGN_IN_ROUTE_LIMITS } from "@/lib/auth/routeLimit";
import { NextResponse } from "next/server";

// Retired. This compared a password to ADMIN_EMAIL/ADMIN_PASSWORD env vars
// (non-constant-time, no rate limit) and issued no session — the "admin"
// state lived in localStorage. Admins now sign in via /api/scholar-auth/login
// as an AAROGYA_ADMIN account.
export async function POST() {
  // RAG Phase 7: rate-limited per client address and per user at the door (src/lib/auth/routeLimit.ts).
  const limited = await limitRoute("admin-auth", SIGN_IN_ROUTE_LIMITS);
  if (limited) return limited;
  return NextResponse.json(
    { error: "This sign-in method has been retired. Use /admin/login." },
    { status: 410 }
  );
}
