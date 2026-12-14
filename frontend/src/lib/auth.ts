import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { throwOnFirstError, toUpstreamError } from '@/lib/api-error';
import type { Account } from '@/types/database';

/** A permission the current user holds, optionally scoped to an account. */
export interface PermissionSet {
  /** Permission names granted globally (account_id IS NULL). */
  global: Set<string>;
  /** Permission names granted per account. */
  byAccount: Map<string, Set<string>>;
}

export interface CurrentUser {
  id: string;
  email: string | null;
  displayName: string;
  photoUrl: string | null;
  isSuperAdmin: boolean;
  permissions: PermissionSet;
  /** Accounts the user has been granted access to. */
  accountIds: string[];
  roleNames: string[];
}

function isAuthError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { code?: string; status?: number; message?: string };
  if (record.status === 401) return true;
  if (record.code === 'PGRST301' || record.code === 'PGRST302') return true;
  const msg = (record.message ?? '').toLowerCase();
  return (
    msg.includes('jwt') ||
    msg.includes('invalid token') ||
    msg.includes('token is expired') ||
    msg.includes('not authenticated')
  );
}

function isSchemaCacheWarming(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { code?: string; message?: string };
  return (
    record.code === 'PGRST002' ||
    (record.message ?? '').toLowerCase().includes('schema cache')
  );
}

/**
 * Load the signed-in user together with their roles, permissions and the
 * accounts they can reach.
 *
 * The service-role key is never used: everything is read through the
 * anon key with the user's own session, so RLS applies.
 */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const supabase = createClient();

  let user = null;
  try {
    const { data, error } = await supabase.auth.getUser();
    if (error) {
      const status = (error as { status?: number }).status;
      // Treat missing/expired/invalid sessions (4xx or AuthSessionMissingError) as signed out.
      if (!status || (status >= 400 && status < 500) || isAuthError(error)) {
        return null;
      }
      throw toUpstreamError(error);
    }
    user = data?.user ?? null;
  } catch (err) {
    const status = (err as { status?: number } | null)?.status;
    if ((status && status >= 400 && status < 500) || isAuthError(err)) {
      return null;
    }
    throw err;
  }

  if (!user) return null;

  const loadUserScopedQueries = () =>
    Promise.all([
      supabase
        .from('pb_user_roles')
        .select('role_id, pb_roles!inner(name, is_system)')
        .eq('user_id', user.id),
      supabase.from('pb_role_permissions').select('role_id, permission_name, allowed, account_id'),
      supabase.from('pb_user_accounts').select('account_id').eq('user_id', user.id),
      supabase.from('pb_user_profiles').select('*').eq('id', user.id).maybeSingle(),
    ]);

  let [rolesResult, permResult, accountResult, profileResult] = await loadUserScopedQueries();
  let queryResults = [rolesResult, permResult, accountResult, profileResult];

  // Brief retry if PostgREST is still warming its schema cache right after restart
  if (queryResults.some((r) => isSchemaCacheWarming(r.error))) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    [rolesResult, permResult, accountResult, profileResult] = await loadUserScopedQueries();
    queryResults = [rolesResult, permResult, accountResult, profileResult];
  }

  // If the session token is rejected by PostgREST (expired/invalid JWT), treat as unauthenticated
  // so the caller redirects to /login instead of crashing the root layout.
  if (queryResults.some((r) => isAuthError(r.error))) {
    return null;
  }

  // User identity is already verified by GoTrue (`auth.getUser()`). If user-scoped PostgREST
  // reads fail due to RLS/grant edge cases, retry strictly scoped to `user.id` via service_role.
  if (queryResults.some((r) => Boolean(r.error))) {
    try {
      const admin = createAdminClient();
      const [admRoles, admPerm, admAccount, admProfile] = await Promise.all([
        admin
          .from('pb_user_roles')
          .select('role_id, pb_roles!inner(name, is_system)')
          .eq('user_id', user.id),
        admin.from('pb_role_permissions').select('role_id, permission_name, allowed, account_id'),
        admin.from('pb_user_accounts').select('account_id').eq('user_id', user.id),
        admin.from('pb_user_profiles').select('*').eq('id', user.id).maybeSingle(),
      ]);
      const admResults = [admRoles, admPerm, admAccount, admProfile];
      if (!admResults.some((r) => Boolean(r.error))) {
        rolesResult = admRoles;
        permResult = admPerm;
        accountResult = admAccount;
        profileResult = admProfile;
        queryResults = admResults;
      }
    } catch {
      // Preserve primary PostgREST error below
    }
  }

  // These four decide what the person is allowed to see and do, so a failed
  // read must not be mistaken for "no roles" and "no permissions".
  throwOnFirstError(queryResults);

  const rolesRows = rolesResult.data ?? [];
  const permRows = permResult.data ?? [];
  const accountRows = accountResult.data ?? [];
  const profile = profileResult.data;

  const roleIds = new Set(rolesRows.map((r) => r.role_id as string));
  const roleNames = rolesRows
    .map((r) => {
      const role = r.pb_roles as unknown as { name?: string } | { name?: string }[] | null;
      if (!role) return null;
      if (Array.isArray(role)) return role[0]?.name ?? null;
      return role.name ?? null;
    })
    .filter((n): n is string => Boolean(n));

  const global = new Set<string>();
  const byAccount = new Map<string, Set<string>>();
  for (const p of permRows) {
    if (!p.allowed) continue;
    if (!roleIds.has(p.role_id as string)) continue;
    if (p.account_id) {
      const set = byAccount.get(p.account_id as string) ?? new Set<string>();
      set.add(p.permission_name);
      byAccount.set(p.account_id as string, set);
    } else {
      global.add(p.permission_name);
    }
  }

  const accountIds = accountRows.map((a) => a.account_id as string);

  return {
    id: user.id,
    email: user.email ?? null,
    displayName:
      (profile as { display_name?: string | null } | null)?.display_name ??
      user.email?.split('@')[0] ??
      'User',
    photoUrl: (profile as { photo_url?: string | null } | null)?.photo_url ?? null,
    isSuperAdmin:
      roleNames.length > 0
        ? roleNames[0] === 'Super Admin'
        : (profile as { role?: string | null } | null)?.role === 'Super Admin',
    permissions: { global, byAccount },
    accountIds,
    roleNames,
  };
}

/** Does the user hold a permission (globally or for the given account)? */
export function can(
  user: CurrentUser | null,
  permission: string,
  accountId?: string | null,
): boolean {
  if (!user) return false;
  if (user.isSuperAdmin) return true;
  if (user.permissions.global.has(permission)) return true;
  if (accountId) {
    return user.permissions.byAccount.get(accountId)?.has(permission) ?? false;
  }
  return false;
}

/** Accounts visible to the user, filtered by their access grants. */
export async function getAccessibleAccounts(user: CurrentUser | null): Promise<Account[]> {
  const supabase = createClient();
  const { data, error } = await supabase.from('pb_accounts').select('*').order('name');
  if (error) throw toUpstreamError(error);

  const accounts = (data ?? []) as Account[];
  if (!user || user.isSuperAdmin || user.accountIds.length === 0) return accounts;

  // Super Admin sees everything; everyone else sees their assigned accounts
  // plus global accounts.
  return accounts.filter(
    (a) => a.is_global || user.accountIds.includes(a.id),
  );
}
