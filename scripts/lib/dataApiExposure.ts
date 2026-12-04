import type { PrismaClient } from "@prisma/client";

/**
 * Security wave 1: what Supabase's Data API roles could read, and which tables lack row-level security. Used by
 * staging:check (it fails on any finding) and verify-postgres-public-api-roles.
 */
export async function dataApiExposure(db: Pick<PrismaClient, "$queryRaw">): Promise<{ readable: string[]; withoutRls: string[] }> {
  const readable = await db.$queryRaw<{ t: string }[]>`
    SELECT r.rolname || ' → ' || c.relname AS t
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN (SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')) r
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'm', 'p') AND has_table_privilege(r.rolname, c.oid, 'SELECT')
    ORDER BY 1`;
  const withoutRls = await db.$queryRaw<{ t: string }[]>`
    SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity AND c.relname <> '_prisma_migrations'
    ORDER BY 1`;
  return { readable: readable.map((x) => x.t), withoutRls: withoutRls.map((x) => x.t) };
}
