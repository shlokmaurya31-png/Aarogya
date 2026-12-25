import type { PlatformRole } from "@prisma/client";

/**
 * What each console role may do (docs/PLATFORM_CONSOLE_DESIGN.md §2). No server imports, so the shell can filter its
 * navigation with it; every route still checks on the server (requireConsole).
 *
 * REVENUE (security wave 2): Aarogya's own subscription invoices and payments, and hospital-level billing totals
 * (aggregates, "<5" suppressed). Owners and admins only. It is a console capability, not a hospital permission: it
 * never grants a bill, a line item or anything per patient.
 */
export type ConsoleCapability = "VIEW" | "SUPPORT" | "CHANGE" | "APPROVE" | "MANAGE_OWNERS" | "REVENUE";
export const CONSOLE_CAPABILITIES: Record<PlatformRole, ConsoleCapability[]> = {
  PLATFORM_OWNER: ["VIEW", "SUPPORT", "CHANGE", "APPROVE", "MANAGE_OWNERS", "REVENUE"],
  PLATFORM_ADMIN: ["VIEW", "SUPPORT", "CHANGE", "APPROVE", "REVENUE"],
  PLATFORM_SUPPORT: ["VIEW", "SUPPORT"],
  PLATFORM_VIEWER: ["VIEW"],
};
export const may = (role: PlatformRole, cap: ConsoleCapability) => CONSOLE_CAPABILITIES[role].includes(cap);
