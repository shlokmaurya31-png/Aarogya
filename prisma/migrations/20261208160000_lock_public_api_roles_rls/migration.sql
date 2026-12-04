-- Security wave 1 (preventative): Supabase exposes the public schema through its Data API to the anon and
-- authenticated roles. The app never uses that API (it connects with Prisma), so those roles get nothing here, and
-- every table has row-level security on with no policy: any role that isn't the owner or BYPASSRLS sees no rows.
-- docs/STAGING_SUPABASE.md makes turning the Data API off a required, checked step; staging:check fails otherwise.

-- 1. Nothing for Supabase's API roles (a no-op where they don't exist, as locally). A function, so the revocation can
--    be re-run (and is, by verify-postgres-public-api-roles).
CREATE OR REPLACE FUNCTION "aarogya_revoke_public_api_roles"() RETURNS void AS $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', r);
    END IF;
  END LOOP;
END;
$$ LANGUAGE plpgsql;
SELECT "aarogya_revoke_public_api_roles"();

-- 2. Row-level security on every table, no policies: deny by default for every role but the owner and BYPASSRLS.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;

-- 3. The app's runtime role (20261208150000) reads and writes every row: BYPASSRLS where this connection may grant it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aarogya_app') THEN
    ALTER ROLE aarogya_app BYPASSRLS;
  END IF;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'aarogya_app BYPASSRLS not set here: set it on staging (docs/RUNBOOK.md section 11).';
END $$;
