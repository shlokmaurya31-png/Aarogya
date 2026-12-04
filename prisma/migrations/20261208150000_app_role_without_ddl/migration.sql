-- Security wave 1: a database role for the running app with no DDL rights (docs/RUNBOOK.md §11). It can read and write
-- rows, but not create, alter or drop tables, nor drop the append-only triggers. NOLOGIN until staging exists: set a
-- password and LOGIN there, and point DATABASE_URL at it (migrations keep the owner role, DIRECT_URL).
-- Where this migration may not create roles, it changes nothing and says so.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aarogya_app') THEN
    CREATE ROLE aarogya_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  GRANT USAGE ON SCHEMA public TO aarogya_app;
  REVOKE CREATE ON SCHEMA public FROM aarogya_app;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO aarogya_app;
  GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO aarogya_app;
  GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO aarogya_app;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO aarogya_app;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO aarogya_app;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'aarogya_app not created here (no privilege to create roles): create it on staging (docs/RUNBOOK.md section 11).';
END $$;
