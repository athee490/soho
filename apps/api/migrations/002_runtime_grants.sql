GRANT USAGE ON SCHEMA public TO soho_app;

-- Runtime business data uses only organisation/workspace-scoped tables protected by forced RLS.
GRANT SELECT, INSERT, UPDATE ON business_records TO soho_app;
GRANT SELECT, INSERT, UPDATE ON organisation_settings TO soho_app;
GRANT SELECT, INSERT ON audit_events TO soho_app;

-- Do not grant direct access to credential/session/membership tables.
REVOKE ALL ON users, auth_sessions, memberships, organisations, workspaces, branches FROM soho_app;

CREATE OR REPLACE FUNCTION soho_login_user(p_email text)
RETURNS TABLE(id uuid, email text, name text, password_hash text, active boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT u.id, u.email, u.name, u.password_hash, u.active
  FROM public.users u WHERE u.email = lower(p_email) LIMIT 1
$$;
CREATE OR REPLACE FUNCTION soho_session_user(p_jti uuid, p_user_id uuid)
RETURNS TABLE(email text, name text, active boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT u.email, u.name, (u.active AND s.revoked_at IS NULL AND s.expires_at > now()) AS active
  FROM public.auth_sessions s JOIN public.users u ON u.id = s.user_id
  WHERE s.token_jti = p_jti AND s.user_id = p_user_id LIMIT 1
$$;
CREATE OR REPLACE FUNCTION soho_create_session(p_user_id uuid, p_jti uuid, p_expires_at timestamptz)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  INSERT INTO public.auth_sessions (user_id, token_jti, expires_at) VALUES (p_user_id, p_jti, p_expires_at)
$$;
CREATE OR REPLACE FUNCTION soho_revoke_session(p_jti uuid, p_user_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  UPDATE public.auth_sessions SET revoked_at=now() WHERE token_jti=p_jti AND user_id=p_user_id AND revoked_at IS NULL
$$;
CREATE OR REPLACE FUNCTION soho_list_memberships(p_user_id uuid)
RETURNS TABLE(organisation_id uuid, organisation_name text, organisation_slug text, workspace_id uuid, workspace_name text, workspace_slug text, role text, branch_ids uuid[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT m.organisation_id, o.name, o.slug, m.workspace_id, w.name, w.slug, m.role, m.branch_ids
  FROM public.memberships m JOIN public.organisations o ON o.id=m.organisation_id
  JOIN public.workspaces w ON w.id=m.workspace_id AND w.organisation_id=m.organisation_id
  WHERE m.user_id=p_user_id AND m.active AND o.active AND w.active ORDER BY o.name,w.name
$$;
CREATE OR REPLACE FUNCTION soho_find_membership(p_user_id uuid, p_organisation_id uuid, p_workspace_id uuid)
RETURNS TABLE(user_id uuid, organisation_id uuid, workspace_id uuid, branch_ids uuid[], role text, active boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT m.user_id,m.organisation_id,m.workspace_id,m.branch_ids,m.role,(m.active AND o.active AND w.active)
  FROM public.memberships m JOIN public.organisations o ON o.id=m.organisation_id
  JOIN public.workspaces w ON w.id=m.workspace_id AND w.organisation_id=m.organisation_id
  WHERE m.user_id=p_user_id AND m.organisation_id=p_organisation_id AND m.workspace_id=p_workspace_id LIMIT 1
$$;
REVOKE ALL ON FUNCTION soho_login_user(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION soho_session_user(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION soho_create_session(uuid,uuid,timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION soho_revoke_session(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION soho_list_memberships(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION soho_find_membership(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION soho_login_user(text) TO soho_app;
GRANT EXECUTE ON FUNCTION soho_session_user(uuid,uuid) TO soho_app;
GRANT EXECUTE ON FUNCTION soho_create_session(uuid,uuid,timestamptz) TO soho_app;
GRANT EXECUTE ON FUNCTION soho_revoke_session(uuid,uuid) TO soho_app;
GRANT EXECUTE ON FUNCTION soho_list_memberships(uuid) TO soho_app;
GRANT EXECUTE ON FUNCTION soho_find_membership(uuid,uuid,uuid) TO soho_app;
