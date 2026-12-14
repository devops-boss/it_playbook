-- ============================================================================
-- 41_ensure_runtime_grants.sql
-- Guarantee runtime schema, table, sequence, and helper RPC privileges for
-- PostgREST (authenticator), authenticated, and service roles while keeping
-- anon table/sequence access and public schema CREATE locked down.
-- ============================================================================

GRANT USAGE ON SCHEMA public TO postgres, supabase_admin, service_role, service, authenticator, authenticated, anon;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'extensions') THEN
    EXECUTE 'GRANT USAGE ON SCHEMA extensions TO postgres, supabase_admin, service_role, service, authenticator, authenticated, anon';
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator') THEN
    ALTER ROLE authenticator WITH LOGIN;
    GRANT anon, authenticated, service_role, service TO authenticator;
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO postgres, supabase_admin, service_role, service;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO postgres, supabase_admin, service_role, service;
GRANT ALL PRIVILEGES ON ALL ROUTINES IN SCHEMA public TO postgres, supabase_admin, service_role, service;

GRANT EXECUTE ON FUNCTION public.has_permission(TEXT) TO authenticated, service_role, service;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated, service_role, service;
GRANT EXECUTE ON FUNCTION public.has_account_access(UUID) TO authenticated, service_role, service;

-- Notify PostgREST to reload schema and role privileges
NOTIFY pgrst, 'reload schema';
