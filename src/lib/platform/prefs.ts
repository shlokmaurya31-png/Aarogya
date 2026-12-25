import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { emitDomainEvent } from "@/lib/events/emit";
import { ConsoleError, type ConsoleActor } from "./access";
import { consoleEvent, writeAuditRow } from "./audit";

/**
 * Command centre §17.4: a member's own console preferences: the sidebar, favourites, recent items, the home layout and
 * which notifications they've read. A member's own view of the console, never another's, and no patient data (screens,
 * hospitals and reports by their console link only). Saving the home layout and changing favourites are deliberate
 * choices, so they are audited (decision 10); recent items and read marks are bookkeeping.
 */
export interface Tile { id: string; size: "S" | "M" | "L" }
export interface Prefs { sidebarCollapsed: boolean; favourites: { href: string; label: string }[]; recent: { href: string; label: string }[]; layout: Tile[] | null; read: string[] }
const EMPTY: Prefs = { sidebarCollapsed: false, favourites: [], recent: [], layout: null, read: [] };
const HREF = /^\/console(\/[a-zA-Z0-9/_\-.?=&%]*)?$/;
const link = (v: unknown): { href: string; label: string } | null => {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const href = typeof o.href === "string" ? o.href.slice(0, 200) : "", label = typeof o.label === "string" ? o.label.trim().slice(0, 80) : "";
  return HREF.test(href) && label ? { href, label } : null;
};

export async function getPrefs(userId: string): Promise<Prefs> {
  const row = await prisma.consoleUserPref.findUnique({ where: { userId }, select: { prefs: true } });
  return { ...EMPTY, ...((row?.prefs ?? {}) as Partial<Prefs>) };
}
async function write(userId: string, next: Prefs) {
  await prisma.consoleUserPref.upsert({ where: { userId }, create: { userId, prefs: next as unknown as Prisma.InputJsonValue }, update: { prefs: next as unknown as Prisma.InputJsonValue } });
}

/** Bookkeeping: the sidebar state, a recent item, notification read marks (not audited: decision 10). */
export async function savePrefBookkeeping(actor: Pick<ConsoleActor, "userId">, b: Record<string, unknown>) {
  const p = await getPrefs(actor.userId);
  if (typeof b.sidebarCollapsed === "boolean") p.sidebarCollapsed = b.sidebarCollapsed;
  const r = link(b.recent);
  if (r) p.recent = [r, ...p.recent.filter((x) => x.href !== r.href)].slice(0, 10);
  if (Array.isArray(b.read)) p.read = [...new Set([...b.read.filter((x): x is string => typeof x === "string" && /^[a-z0-9:._-]{1,120}$/i.test(x)), ...p.read])].slice(0, 300);
  await write(actor.userId, p);
}

/** A favourite added or removed (audited, with its event). */
export async function toggleFavourite(actor: ConsoleActor, v: unknown) {
  const f = link(v);
  if (!f) throw new ConsoleError(400, "BAD_PARAMS", "Not a console screen.");
  await prisma.$transaction(async (tx) => {
    const row = await tx.consoleUserPref.findUnique({ where: { userId: actor.userId }, select: { prefs: true } });
    const p = { ...EMPTY, ...((row?.prefs ?? {}) as Partial<Prefs>) };
    const had = p.favourites.some((x) => x.href === f.href);
    p.favourites = had ? p.favourites.filter((x) => x.href !== f.href) : [...p.favourites, f].slice(0, 30);
    await tx.consoleUserPref.upsert({ where: { userId: actor.userId }, create: { userId: actor.userId, prefs: p as unknown as Prisma.InputJsonValue }, update: { prefs: p as unknown as Prisma.InputJsonValue } });
    const r = { actor, action: had ? "prefs.unfavourite" : "prefs.favourite", targetType: "ConsoleScreen", targetId: f.href.slice(0, 120), outcome: "DONE" as const };
    await emitDomainEvent(tx, { ...consoleEvent(await writeAuditRow(tx, r), r), type: "PlatformActionRecorded" });
  });
}

/** The home layout (audited, with its event). Only known tile ids; at most 40 tiles. */
export async function saveLayout(actor: ConsoleActor, v: unknown, known: ReadonlySet<string>) {
  if (!Array.isArray(v) || v.length > 40) throw new ConsoleError(400, "BAD_PARAMS", "A layout is a list of up to 40 tiles.");
  const layout: Tile[] = [];
  for (const t of v as Record<string, unknown>[]) {
    if (typeof t?.id !== "string" || !known.has(t.id) || layout.some((x) => x.id === t.id)) throw new ConsoleError(400, "BAD_PARAMS", "Unknown tile.");
    layout.push({ id: t.id, size: t.size === "S" || t.size === "L" ? t.size : "M" });
  }
  await prisma.$transaction(async (tx) => {
    const row = await tx.consoleUserPref.findUnique({ where: { userId: actor.userId }, select: { prefs: true } });
    const p = { ...EMPTY, ...((row?.prefs ?? {}) as Partial<Prefs>), layout };
    await tx.consoleUserPref.upsert({ where: { userId: actor.userId }, create: { userId: actor.userId, prefs: p as unknown as Prisma.InputJsonValue }, update: { prefs: p as unknown as Prisma.InputJsonValue } });
    const r = { actor, action: "prefs.layout", targetType: "ConsoleHome", targetId: `${layout.length} tiles`, outcome: "DONE" as const };
    await emitDomainEvent(tx, { ...consoleEvent(await writeAuditRow(tx, r), r), type: "PlatformActionRecorded" });
  });
  return { tiles: layout.length };
}
