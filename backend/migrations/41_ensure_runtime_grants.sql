-- ============================================================================
-- 41_ensure_runtime_grants.sql
-- Guarantee runtime schema, table, sequence, and helper RPC privileges for
-- authenticated and service roles after security hardening while keeping
-- anon table/sequence access and public schema CREATE locked down.
-- ============================================================================

GRANT USAGE ON SCHEMA public TO postgres, supabase_admin, service_role, service, authenticator, authenticated, anon;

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
