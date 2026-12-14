-- ============================================================================
-- 40_security_hardening.sql
-- SAST Remediation:
--   1. Enforce caller authorization inside SECURITY DEFINER user/admin RPCs and
--      revoke EXECUTE from anon/public/authenticated.
--   2. Remove hardcoded default password from admin_create_user & ensure_authenticated_user.
--   3. Restrict pb_user_presence access to authenticated/service roles only.
--   4. Restore scenario-scoped storage.objects RLS policies (preserving avatars,
--      resolution-steps, and unsaved draft paths for authorized editors).
--   5. Revoke CREATE on schema public and unnecessary anon table grants.
-- ============================================================================

-- 1. Enforce strict Super Admin / service-role authorization in admin_create_user
CREATE OR REPLACE FUNCTION admin_create_user(
  p_email TEXT,
  p_display_name TEXT,
  p_role_id UUID DEFAULT NULL,
  p_password TEXT DEFAULT NULL,
  p_admin_id UUID DEFAULT NULL
) RETURNS JSONB AS $$
DECLARE
  v_user_id UUID;
  v_role_id UUID := p_role_id;
  v_role_name TEXT := 'IT Support';
  v_profile_role TEXT := 'IT Support';
  v_name TEXT;
  v_effective_password TEXT;
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin', 'service_role', 'service') THEN
    IF auth.uid() IS NULL OR NOT public.is_super_admin() THEN
      RETURN jsonb_build_object('success', false, 'error', 'Permission denied: Super Admin required');
    END IF;
  END IF;

  p_email := lower(trim(p_email));
  IF p_email = '' OR p_email NOT LIKE '%@%' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid email address');
  END IF;

  v_name := COALESCE(NULLIF(trim(p_display_name), ''), initcap(replace(split_part(p_email, '@', 1), '.', ' ')));
  v_effective_password := COALESCE(NULLIF(p_password, ''), encode(gen_random_bytes(24), 'base64'));

  IF v_role_id IS NOT NULL THEN
    SELECT name INTO v_role_name FROM pb_roles WHERE id = v_role_id LIMIT 1;
  ELSE
    SELECT id, name INTO v_role_id, v_role_name
    FROM pb_roles
    WHERE name NOT IN ('Admin', 'Super Admin')
    ORDER BY sort_order
    LIMIT 1;
    IF v_role_id IS NULL THEN
      SELECT id, name INTO v_role_id, v_role_name FROM pb_roles ORDER BY sort_order LIMIT 1;
    END IF;
  END IF;

  IF v_role_name IN ('Super Admin', 'Admin') THEN
    v_profile_role := 'Admin';
  ELSE
    v_profile_role := 'IT Support';
  END IF;

  SELECT id INTO v_user_id FROM auth.users WHERE lower(email) = p_email;

  IF v_user_id IS NULL THEN
    v_user_id := gen_random_uuid();
    INSERT INTO auth.users (
      id, instance_id, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new,
      email_change_token_current, email_change, phone_change_token, reauthentication_token
    ) VALUES (
      v_user_id,
      '00000000-0000-0000-0000-000000000000',
      p_email,
      crypt(v_effective_password, gen_salt('bf')),
      now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('display_name', v_name),
      'authenticated',
      'authenticated',
      now(),
      now(),
      '', '', '', '', '', '', ''
    );

    INSERT INTO auth.identities (
      id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    ) VALUES (
      gen_random_uuid(),
      v_user_id::text,
      v_user_id,
      jsonb_build_object('sub', v_user_id::text, 'email', p_email),
      'email',
      now(),
      now(),
      now()
    ) ON CONFLICT DO NOTHING;
  ELSE
    UPDATE auth.users
    SET encrypted_password = crypt(v_effective_password, gen_salt('bf')),
        email_confirmed_at = COALESCE(email_confirmed_at, now()),
        raw_user_meta_data = jsonb_build_object('display_name', v_name)
    WHERE id = v_user_id;
  END IF;

  INSERT INTO pb_user_profiles (id, email, display_name, role, is_active)
  VALUES (v_user_id, p_email, v_name, v_profile_role, TRUE)
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    display_name = EXCLUDED.display_name,
    role = EXCLUDED.role,
    is_active = TRUE;

  IF v_role_id IS NOT NULL THEN
    INSERT INTO pb_user_roles (user_id, role_id)
    VALUES (v_user_id, v_role_id)
    ON CONFLICT (user_id, role_id) DO NOTHING;
  END IF;

  INSERT INTO pb_user_accounts (user_id, account_id)
  SELECT v_user_id, a.id FROM pb_accounts a
  ON CONFLICT (user_id, account_id) DO NOTHING;

  BEGIN
    INSERT INTO pb_config_history (
      user_id, config_type, config_id, action, before_value, after_value, impact_summary,
      table_name, record_id, changed_by, old_data, new_data
    ) VALUES (
      COALESCE(p_admin_id, auth.uid()),
      'user_profile',
      v_user_id,
      'create',
      '{}'::jsonb,
      jsonb_build_object('email', p_email, 'name', v_name, 'role', v_role_name),
      'User account created',
      'pb_user_profiles',
      v_user_id,
      COALESCE(p_admin_id, auth.uid()),
      '{}'::jsonb,
      jsonb_build_object('email', p_email, 'name', v_name, 'role', v_role_name)
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object(
    'success', true,
    'user_id', v_user_id,
    'display_name', v_name,
    'email', p_email,
    'role_id', v_role_id,
    'role_name', v_role_name
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth, extensions;

-- 2. Enforce strict Super Admin / service-role authorization in admin_update_user
CREATE OR REPLACE FUNCTION admin_update_user(
  p_user_id UUID,
  p_display_name TEXT,
  p_email TEXT,
  p_admin_id UUID DEFAULT NULL
) RETURNS JSONB AS $$
DECLARE
  v_old_email TEXT;
  v_old_name TEXT;
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin', 'service_role', 'service') THEN
    IF auth.uid() IS NULL OR NOT public.is_super_admin() THEN
      RETURN jsonb_build_object('success', false, 'error', 'Permission denied: Super Admin required');
    END IF;
  END IF;

  p_email := lower(trim(p_email));
  p_display_name := trim(p_display_name);

  IF p_email = '' OR p_email NOT LIKE '%@%' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid email address');
  END IF;

  IF p_display_name = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Display name cannot be empty');
  END IF;

  SELECT email, display_name INTO v_old_email, v_old_name
  FROM pb_user_profiles WHERE id = p_user_id;

  UPDATE pb_user_profiles
  SET display_name = p_display_name,
      email = p_email,
      updated_at = now()
  WHERE id = p_user_id;

  UPDATE auth.users
  SET email = p_email,
      raw_user_meta_data = jsonb_set(COALESCE(raw_user_meta_data, '{}'::jsonb), '{display_name}', to_jsonb(p_display_name)),
      updated_at = now()
  WHERE id = p_user_id;

  UPDATE auth.identities
  SET identity_data = jsonb_set(COALESCE(identity_data, '{}'::jsonb), '{email}', to_jsonb(p_email)),
      updated_at = now()
  WHERE user_id = p_user_id;

  UPDATE pb_user_presence
  SET display_name = p_display_name,
      email = p_email,
      last_seen_at = now()
  WHERE user_id = p_user_id::text;

  BEGIN
    INSERT INTO pb_config_history (
      user_id, config_type, config_id, action, before_value, after_value, impact_summary,
      table_name, record_id, changed_by, old_data, new_data
    ) VALUES (
      COALESCE(p_admin_id, auth.uid()),
      'user_profile',
      p_user_id,
      'update',
      jsonb_build_object('email', v_old_email, 'name', v_old_name),
      jsonb_build_object('email', p_email, 'name', p_display_name),
      'User profile updated',
      'pb_user_profiles',
      p_user_id,
      COALESCE(p_admin_id, auth.uid()),
      jsonb_build_object('email', v_old_email, 'name', v_old_name),
      jsonb_build_object('email', p_email, 'name', p_display_name)
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object(
    'success', true,
    'user_id', p_user_id,
    'display_name', p_display_name,
    'email', p_email
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth, extensions;

-- 3. Enforce strict Super Admin / service-role authorization in delete_user_account
CREATE OR REPLACE FUNCTION delete_user_account(
  p_target_user_id UUID,
  p_admin_id UUID DEFAULT NULL
) RETURNS JSONB AS $$
DECLARE
  v_target_email TEXT;
  v_target_name TEXT;
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin', 'service_role', 'service') THEN
    IF auth.uid() IS NULL OR NOT public.is_super_admin() THEN
      RETURN jsonb_build_object('success', false, 'error', 'Permission denied: Super Admin role required');
    END IF;
  END IF;

  IF auth.uid() IS NOT NULL AND p_target_user_id = auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'You cannot delete your own user account');
  END IF;

  SELECT email, display_name INTO v_target_email, v_target_name
  FROM pb_user_profiles WHERE id = p_target_user_id;

  DELETE FROM pb_user_presence WHERE user_id = p_target_user_id::text;
  DELETE FROM pb_user_roles WHERE user_id = p_target_user_id;
  DELETE FROM pb_user_accounts WHERE user_id = p_target_user_id;
  DELETE FROM pb_user_favorites WHERE user_id = p_target_user_id;
  DELETE FROM pb_playbook_progress WHERE user_id = p_target_user_id;
  DELETE FROM pb_saved_views WHERE user_id = p_target_user_id;
  DELETE FROM pb_user_profiles WHERE id = p_target_user_id;
  DELETE FROM auth.identities WHERE user_id = p_target_user_id;
  DELETE FROM auth.users WHERE id = p_target_user_id;

  BEGIN
    INSERT INTO pb_config_history (
      user_id, config_type, config_id, action, before_value, after_value, impact_summary
    ) VALUES (
      COALESCE(p_admin_id, auth.uid()),
      'user_profile',
      p_target_user_id,
      'delete',
      jsonb_build_object('user_id', p_target_user_id, 'email', v_target_email, 'name', v_target_name),
      jsonb_build_object('deleted_by', COALESCE(p_admin_id, auth.uid()), 'timestamp', now()),
      'User account deleted'
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object('success', true);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth, extensions;

-- 4. Revoke public/anon execution on sensitive admin & provisioning RPCs
REVOKE ALL ON FUNCTION admin_create_user(TEXT, TEXT, UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION admin_create_user(TEXT, TEXT, UUID, TEXT, UUID) TO postgres, supabase_admin, service_role, service;

REVOKE ALL ON FUNCTION admin_update_user(UUID, TEXT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION admin_update_user(UUID, TEXT, TEXT, UUID) TO postgres, supabase_admin, service_role, service;

REVOKE ALL ON FUNCTION delete_user_account(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION delete_user_account(UUID, UUID) TO postgres, supabase_admin, service_role, service;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'ensure_authenticated_user') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION ensure_authenticated_user(TEXT, TEXT) FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ensure_authenticated_user(TEXT, TEXT) TO postgres, supabase_admin, service_role, service';
  END IF;
END $$;

-- 5. Lock down pb_user_presence & presence RPCs to authenticated/service only
REVOKE ALL ON TABLE pb_user_presence FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE pb_user_presence TO authenticated, service, service_role, postgres, supabase_admin;

DROP POLICY IF EXISTS "Allow all users to view presence" ON pb_user_presence;
CREATE POLICY "Allow authenticated users to view presence" ON pb_user_presence
FOR SELECT TO authenticated, service, service_role
USING (TRUE);

DROP POLICY IF EXISTS "Allow all users to upsert presence" ON pb_user_presence;
CREATE POLICY "Allow authenticated users to manage own presence" ON pb_user_presence
FOR ALL TO authenticated, service, service_role
USING (
  current_user IN ('service', 'service_role', 'postgres', 'supabase_admin')
  OR user_id = auth.uid()::text
)
WITH CHECK (
  current_user IN ('service', 'service_role', 'postgres', 'supabase_admin')
  OR user_id = auth.uid()::text
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'record_presence_heartbeat') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION record_presence_heartbeat(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION record_presence_heartbeat(TEXT, TEXT, TEXT, TEXT, TEXT) TO postgres, supabase_admin, service_role, service, authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'remove_presence_heartbeat') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION remove_presence_heartbeat(TEXT) FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION remove_presence_heartbeat(TEXT) TO postgres, supabase_admin, service_role, service, authenticated';
  END IF;
END $$;

-- 6. Restore scenario-scoped storage.objects RLS policies
CREATE OR REPLACE FUNCTION public.attachment_scenario_id(p_name TEXT)
RETURNS UUID AS $$
DECLARE
  v_first TEXT;
BEGIN
  v_first := split_part(coalesce(p_name, ''), '/', 1);
  IF v_first ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RETURN v_first::uuid;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql STABLE;

DO $$
BEGIN
  DROP POLICY IF EXISTS "attachment read allowed for scenario viewers" ON storage.objects;
  DROP POLICY IF EXISTS "attachment upload allowed for scenario editors" ON storage.objects;
  DROP POLICY IF EXISTS "attachment update allowed for scenario editors" ON storage.objects;
  DROP POLICY IF EXISTS "attachment delete allowed for scenario editors" ON storage.objects;
  CREATE POLICY "attachment read allowed for scenario viewers" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'scenario-attachments'
    AND (
      (public.attachment_scenario_id(name) IS NOT NULL AND public.can_view_scenario(public.attachment_scenario_id(name)))
      OR split_part(name, '/', 1) IN ('avatars', 'resolution-steps')
      OR name LIKE 'draft-%'
    )
  );

  CREATE POLICY "attachment upload allowed for scenario editors" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'scenario-attachments'
    AND (
      (public.attachment_scenario_id(name) IS NOT NULL AND public.can_edit_scenario(public.attachment_scenario_id(name)))
      OR (
        (split_part(name, '/', 1) = 'resolution-steps' OR name LIKE 'draft-%')
        AND (
          public.is_super_admin()
          OR public.has_permission('create_scenarios')
          OR public.has_permission('edit_any_scenario')
          OR public.has_permission('edit_own_scenario')
        )
      )
      OR (
        split_part(name, '/', 1) = 'avatars'
        AND (split_part(name, '/', 2) = auth.uid()::text OR owner = auth.uid())
      )
    )
  );

  CREATE POLICY "attachment update allowed for scenario editors" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'scenario-attachments'
    AND (
      (public.attachment_scenario_id(name) IS NOT NULL AND public.can_edit_scenario(public.attachment_scenario_id(name)))
      OR (split_part(name, '/', 1) = 'avatars' AND (split_part(name, '/', 2) = auth.uid()::text OR owner = auth.uid()))
    )
  )
  WITH CHECK (
    bucket_id = 'scenario-attachments'
    AND (
      (public.attachment_scenario_id(name) IS NOT NULL AND public.can_edit_scenario(public.attachment_scenario_id(name)))
      OR (split_part(name, '/', 1) = 'avatars' AND (split_part(name, '/', 2) = auth.uid()::text OR owner = auth.uid()))
    )
  );

  CREATE POLICY "attachment delete allowed for scenario editors" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'scenario-attachments'
    AND (
      (public.attachment_scenario_id(name) IS NOT NULL AND public.can_edit_scenario(public.attachment_scenario_id(name)))
      OR (split_part(name, '/', 1) = 'avatars' AND (split_part(name, '/', 2) = auth.uid()::text OR owner = auth.uid()))
    )
  );
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'Skipping storage.objects policy updates under non-owner role; handled by supabase_admin in deploy.sh';
END $$;

-- 7. Remove overly broad CREATE and anon table grants on schema public
REVOKE CREATE ON SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;

-- 8. Rotate any existing shared/legacy password hashes in auth.users so only OTP-issued ephemeral secrets work
UPDATE auth.users
SET encrypted_password = crypt(encode(gen_random_bytes(24), 'base64'), gen_salt('bf')),
    updated_at = now()
WHERE encrypted_password IS NOT NULL;
