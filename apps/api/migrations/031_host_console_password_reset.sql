ALTER TABLE public.auth_security_events
  DROP CONSTRAINT IF EXISTS auth_security_events_event_type_check;
ALTER TABLE public.auth_security_events
  ADD CONSTRAINT auth_security_events_event_type_check CHECK(event_type IN (
    'recovery_codes_rotated','password_changed','password_recovered','password_recovery_failed',
    'password_admin_reset','mfa_enabled','mfa_disabled','mfa_recovery_code_used','mfa_admin_reset',
    'new_device_login','login_success','login_failure'
  ));

CREATE OR REPLACE FUNCTION public.soho_write_security_audit(
  p_user_id uuid,p_organisation_id uuid,p_action text,p_request_id text
)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE event_summary text; inserted_count integer := 0; scope_row record; event_actor uuid;
  previous_organisation text; previous_workspace text; safe_request_id text;
BEGIN
  IF p_action NOT IN (
    'login_success','login_failure','password_changed','password_recovered','password_recovery_failed',
    'password_admin_reset','recovery_codes_rotated','mfa_enabled','mfa_disabled','mfa_recovery_code_used','mfa_admin_reset',
    'new_device_login','session_revoked','sessions_revoked','api_token_created','api_token_revoked'
  ) THEN RAISE EXCEPTION 'unsupported security audit action'; END IF;
  event_summary := CASE p_action
    WHEN 'login_success' THEN 'Login succeeded.'
    WHEN 'login_failure' THEN 'Login failed.'
    WHEN 'password_changed' THEN 'Password changed.'
    WHEN 'password_recovered' THEN 'Password recovered.'
    WHEN 'password_recovery_failed' THEN 'Password recovery failed.'
    WHEN 'password_admin_reset' THEN 'Password reset by a host-console operator.'
    WHEN 'recovery_codes_rotated' THEN 'MFA recovery codes rotated.'
    WHEN 'mfa_enabled' THEN 'MFA enabled.'
    WHEN 'mfa_disabled' THEN 'MFA disabled.'
    WHEN 'mfa_recovery_code_used' THEN 'MFA recovery code used.'
    WHEN 'mfa_admin_reset' THEN 'MFA reset by an operator.'
    WHEN 'new_device_login' THEN 'Sign-in from a new device.'
    WHEN 'session_revoked' THEN 'A session was revoked.'
    WHEN 'sessions_revoked' THEN 'Active sessions were revoked.'
    WHEN 'api_token_created' THEN 'A personal API token was created.'
    WHEN 'api_token_revoked' THEN 'A personal API token was revoked.'
  END;
  event_actor := CASE WHEN p_action IN ('login_failure','mfa_admin_reset','password_admin_reset') THEN NULL ELSE p_user_id END;
  safe_request_id := CASE WHEN p_request_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN lower(p_request_id) ELSE NULL END;
  previous_organisation := current_setting('app.organisation_id',true);
  previous_workspace := current_setting('app.workspace_id',true);
  FOR scope_row IN
    WITH scopes AS (
      SELECT DISTINCT membership.organisation_id,membership.workspace_id
      FROM public.memberships AS membership
      JOIN public.organisations AS organisation ON organisation.id=membership.organisation_id AND organisation.active
      JOIN public.workspaces AS workspace ON workspace.organisation_id=membership.organisation_id AND workspace.id=membership.workspace_id AND workspace.active
      WHERE p_user_id IS NOT NULL AND membership.user_id=p_user_id AND membership.active
        AND (p_organisation_id IS NULL OR membership.organisation_id=p_organisation_id)
      UNION
      SELECT workspace.organisation_id,workspace.id
      FROM public.workspaces AS workspace
      JOIN public.organisations AS organisation ON organisation.id=workspace.organisation_id AND organisation.active
      WHERE p_organisation_id IS NOT NULL AND workspace.organisation_id=p_organisation_id AND workspace.active
        AND (p_user_id IS NULL OR NOT EXISTS (
          SELECT 1 FROM public.memberships AS membership
          WHERE membership.user_id=p_user_id AND membership.organisation_id=p_organisation_id AND membership.active
        ))
    ) SELECT organisation_id,workspace_id FROM scopes ORDER BY organisation_id,workspace_id
  LOOP
    PERFORM set_config('app.organisation_id',scope_row.organisation_id::text,true);
    PERFORM set_config('app.workspace_id',scope_row.workspace_id::text,true);
    INSERT INTO public.audit_events(organisation_id,workspace_id,actor_user_id,action,module,entity,record_id,summary,request_id)
    VALUES(scope_row.organisation_id,scope_row.workspace_id,event_actor,p_action,'identity','security_event',p_user_id,event_summary,safe_request_id);
    inserted_count := inserted_count + 1;
  END LOOP;
  PERFORM set_config('app.organisation_id',coalesce(previous_organisation,''),true);
  PERFORM set_config('app.workspace_id',coalesce(previous_workspace,''),true);
  RETURN inserted_count;
END
$$;

REVOKE ALL ON FUNCTION public.soho_reset_password(text,text) FROM PUBLIC,soho_app;
DROP FUNCTION IF EXISTS public.soho_reset_password(text,text);

CREATE FUNCTION public.soho_reset_password(p_email text,p_password_hash text,p_operator text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE target uuid; event_request_id text := gen_random_uuid()::text;
BEGIN
  IF p_email IS NULL OR length(btrim(p_email))=0 THEN RAISE EXCEPTION 'invalid account email'; END IF;
  IF p_password_hash IS NULL OR p_password_hash NOT LIKE '$argon2id$v=19$m=%'
     OR array_length(string_to_array(p_password_hash,'$'),1) <> 6 THEN
    RAISE EXCEPTION 'password reset requires an Argon2id hash';
  END IF;
  IF p_operator IS NULL OR length(btrim(p_operator)) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'invalid operator label'; END IF;

  SELECT id INTO target FROM public.users WHERE email=lower(btrim(p_email)) FOR UPDATE;
  IF target IS NULL THEN RETURN false; END IF;

  UPDATE public.users SET password_hash=p_password_hash,updated_at=now() WHERE id=target;
  UPDATE public.auth_sessions SET revoked_at=coalesce(revoked_at,now()) WHERE user_id=target AND revoked_at IS NULL;
  INSERT INTO public.auth_security_events(user_id,event_type,operator_label,details,request_id)
  VALUES(target,'password_admin_reset',left(trim(p_operator),120),'Password reset by host-console operator; account active state was preserved.',event_request_id);
  PERFORM public.soho_write_security_audit(target,NULL,'password_admin_reset',event_request_id);
  RETURN true;
END
$$;

REVOKE ALL ON FUNCTION public.soho_reset_password(text,text,text) FROM PUBLIC,soho_app;
