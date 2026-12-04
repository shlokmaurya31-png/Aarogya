/**
 * Security wave 1 — Supabase's Data API roles (anon, authenticated) read nothing, and every table has row-level
 * security on (deny by default).
 *
 *   P1  every table in public has row-level security on (a new table without it fails here)
 *   P2  with Supabase's default grants (SELECT on everything to anon and authenticated), the migration's revocation
 *       leaves those roles nothing to read (the check staging:check runs)
 *   P3  even granted SELECT directly, a role without BYPASSRLS sees no rows of a table that has them
 *
 * Usage: through `npm run verify:all`. Roles this gate has to create (absent locally) are dropped again.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { dataApiExposure } from "./lib/dataApiExposure";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}

async function main() {
  // ── P1 ──
  const before = await dataApiExposure(prisma);
  report("P1: every table has row-level security on", before.withoutRls.length === 0, before.withoutRls.slice(0, 8).join(", ") || "all");

  const created: string[] = [];
  try {
    for (const r of ["anon", "authenticated"]) {
      const exists = Number((await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) n FROM pg_roles WHERE rolname = ${r}`)[0].n) === 1;
      if (!exists) { await prisma.$executeRawUnsafe(`CREATE ROLE ${r} NOLOGIN`); created.push(r); }
      await prisma.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO ${r}`);
      await prisma.$executeRawUnsafe(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${r}`);
    }
    // ── P2 ──
    const granted = (await dataApiExposure(prisma)).readable.length;
    await prisma.$executeRawUnsafe(`SELECT "aarogya_revoke_public_api_roles"()`);
    const after = await dataApiExposure(prisma);
    report("P2: the revocation leaves anon and authenticated nothing to read", granted > 0 && after.readable.length === 0, `readable before ${granted}, after ${after.readable.length}`);

    // ── P3 ──
    await prisma.$executeRawUnsafe(`GRANT SELECT ON "User" TO anon`);
    const rows = Number((await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) n FROM "User"`)[0].n);
    const seen = await prisma.$transaction(async (tx) => { await tx.$executeRawUnsafe("SET LOCAL ROLE anon"); return Number((await tx.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) n FROM "User"`))[0].n); });
    await prisma.$executeRawUnsafe(`REVOKE SELECT ON "User" FROM anon`);
    report("P3: granted SELECT directly, a role without BYPASSRLS still sees no rows", rows > 0 && seen === 0, `owner sees ${rows}, anon sees ${seen}`);
  } finally {
    await prisma.$executeRawUnsafe(`SELECT "aarogya_revoke_public_api_roles"()`).catch(() => undefined);
    for (const r of created) {
      await prisma.$executeRawUnsafe(`REVOKE ALL ON SCHEMA public FROM ${r}`).catch(() => undefined);
      await prisma.$executeRawUnsafe(`DROP OWNED BY ${r}`).catch(() => undefined);
      await prisma.$executeRawUnsafe(`DROP ROLE IF EXISTS ${r}`).catch(() => undefined);
    }
  }
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
