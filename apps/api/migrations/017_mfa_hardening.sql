ALTER TABLE public.users ADD COLUMN IF NOT EXISTS mfa_secret_ciphertext text;

ALTER TABLE public.auth_security_events DROP CONSTRAINT IF EXISTS auth_security_events_event_type_check;
ALTER TABLE public.auth_security_events
  ADD CONSTRAINT auth_security_events_event_type_check
  CHECK (event_type IN (
    'recovery_codes_rotated','password_changed','password_recovered','password_recovery_failed',
    'mfa_enabled','mfa_disabled','mfa_recovery_code_used','mfa_admin_reset'
  ));
ALTER TABLE public.auth_security_events ADD COLUMN IF NOT EXISTS operator_label text;
ALTER TABLE public.auth_security_events ADD COLUMN IF NOT EXISTS details text;

DROP FUNCTION IF EXISTS public.soho_login_user(text);
CREATE FUNCTION public.soho_login_user(p_email text)
RETURNS TABLE(id uuid, email text, name text, password_hash text, active boolean, mfa_enabled boolean, mfa_secret text, mfa_secret_ciphertext text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT u.id,u.email,u.name,u.password_hash,u.active,u.mfa_enabled,u.mfa_secret,u.mfa_secret_ciphertext
  FROM public.users u WHERE u.email=lower(p_email) LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.soho_login_user(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.soho_login_user(text) TO soho_app;

CREATE OR REPLACE FUNCTION public.soho_set_mfa(p_user_id uuid,p_secret text,p_enabled boolean,p_recovery_code_hashes text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF p_enabled AND (p_secret IS NULL OR coalesce(array_length(p_recovery_code_hashes,1),0) <> 10
     OR (SELECT count(DISTINCT h) FROM unnest(p_recovery_code_hashes) AS codes(h)) <> 10
     OR EXISTS (SELECT 1 FROM unnest(p_recovery_code_hashes) AS codes(h) WHERE h !~ '^[a-f0-9]{64}$')) THEN
    RAISE EXCEPTION 'invalid MFA enrollment';
  END IF;
  UPDATE public.users SET mfa_secret_ciphertext=CASE WHEN p_enabled THEN p_secret ELSE NULL END,
    mfa_secret=NULL,mfa_enabled=p_enabled,
    recovery_code_hashes=CASE WHEN p_enabled THEN p_recovery_code_hashes ELSE ARRAY[]::text[] END,
    updated_at=now() WHERE id=p_user_id AND active=true;
  IF NOT FOUND THEN RAISE EXCEPTION 'account is unavailable'; END IF;
  UPDATE public.auth_sessions SET revoked_at=coalesce(revoked_at,now()) WHERE user_id=p_user_id AND revoked_at IS NULL;
END
$$;

DROP FUNCTION IF EXISTS public.soho_session_user(uuid,uuid);
CREATE FUNCTION public.soho_session_user(p_jti uuid, p_user_id uuid)
RETURNS TABLE(email text, name text, active boolean, mfa_enabled boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT u.email,u.name,(u.active AND s.revoked_at IS NULL AND s.expires_at>now() AND s.idle_expires_at>now()) AS active,u.mfa_enabled
  FROM public.auth_sessions s JOIN public.users u ON u.id=s.user_id
  WHERE s.token_jti=p_jti AND s.user_id=p_user_id LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.soho_session_user(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.soho_session_user(uuid,uuid) TO soho_app;

CREATE OR REPLACE FUNCTION public.soho_consume_mfa_recovery_code(p_user_id uuid,p_code_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE consumed uuid;
BEGIN
  IF p_code_hash !~ '^[a-f0-9]{64}$' THEN RETURN false; END IF;
  UPDATE public.users SET recovery_code_hashes=array_remove(recovery_code_hashes,p_code_hash),updated_at=now()
  WHERE id=p_user_id AND active=true AND mfa_enabled=true AND p_code_hash=ANY(recovery_code_hashes)
  RETURNING id INTO consumed;
  RETURN consumed IS NOT NULL;
END
$$;
REVOKE ALL ON FUNCTION public.soho_consume_mfa_recovery_code(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.soho_consume_mfa_recovery_code(uuid,text) TO soho_app;

CREATE OR REPLACE FUNCTION public.soho_log_mfa_event(p_user_id uuid,p_event_type text,p_source_ip inet,p_user_agent text,p_request_id text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF p_event_type NOT IN ('mfa_enabled','mfa_disabled','mfa_recovery_code_used') THEN RAISE EXCEPTION 'invalid MFA event'; END IF;
  INSERT INTO public.auth_security_events(user_id,event_type,source_ip,user_agent,request_id)
  VALUES (p_user_id,p_event_type,p_source_ip,left(p_user_agent,200),left(p_request_id,100));
END
$$;
REVOKE ALL ON FUNCTION public.soho_log_mfa_event(uuid,text,inet,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.soho_log_mfa_event(uuid,text,inet,text,text) TO soho_app;

CREATE OR REPLACE FUNCTION public.soho_admin_reset_mfa(p_email text,p_operator text,p_reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE target uuid;
BEGIN
  IF length(trim(p_operator)) NOT BETWEEN 2 AND 120 OR length(trim(p_reason)) NOT BETWEEN 5 AND 500 THEN
    RAISE EXCEPTION 'operator and reason are required';
  END IF;
  SELECT id INTO target FROM public.users WHERE email=lower(trim(p_email)) AND active=true FOR UPDATE;
  IF target IS NULL THEN RETURN false; END IF;
  UPDATE public.users SET mfa_enabled=false,mfa_secret=NULL,mfa_secret_ciphertext=NULL,recovery_code_hashes=ARRAY[]::text[],updated_at=now() WHERE id=target;
  UPDATE public.auth_sessions SET revoked_at=coalesce(revoked_at,now()) WHERE user_id=target AND revoked_at IS NULL;
  INSERT INTO public.auth_security_events(user_id,event_type,operator_label,details,request_id)
  VALUES (target,'mfa_admin_reset',left(trim(p_operator),120),left(trim(p_reason),500),'host-console-mfa-reset');
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION public.soho_admin_reset_mfa(text,text,text) FROM PUBLIC,soho_app;
