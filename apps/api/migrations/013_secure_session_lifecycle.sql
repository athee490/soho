ALTER TABLE auth_sessions
  ADD COLUMN IF NOT EXISTS device_label text NOT NULL DEFAULT 'Browser';

CREATE TABLE IF NOT EXISTS auth_session_refresh_tokens (
  session_id uuid NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
  token_hash text NOT NULL CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  issued_at timestamptz NOT NULL DEFAULT now(),
  consumed_at timestamptz,
  replaced_by_hash text CHECK (replaced_by_hash IS NULL OR replaced_by_hash ~ '^[a-f0-9]{64}$'),
  PRIMARY KEY (session_id, token_hash)
);
CREATE INDEX IF NOT EXISTS auth_session_refresh_tokens_issued_idx
  ON auth_session_refresh_tokens (issued_at);

DROP FUNCTION IF EXISTS public.soho_create_session(uuid,uuid,timestamptz);
CREATE FUNCTION public.soho_create_session(
  p_user_id uuid,
  p_access_jti uuid,
  p_expires_at timestamptz,
  p_refresh_token_hash text,
  p_device_label text
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE new_session_id uuid;
BEGIN
  INSERT INTO public.auth_sessions (user_id,token_jti,expires_at,idle_expires_at,device_label)
  VALUES (p_user_id,p_access_jti,p_expires_at,LEAST(p_expires_at,now()+interval '30 minutes'),left(coalesce(nullif(p_device_label,''),'Browser'),200))
  RETURNING id INTO new_session_id;

  INSERT INTO public.auth_session_refresh_tokens (session_id,token_hash)
  VALUES (new_session_id,p_refresh_token_hash);

  RETURN new_session_id;
END
$$;

CREATE OR REPLACE FUNCTION public.soho_session_user(p_jti uuid, p_user_id uuid)
RETURNS TABLE(email text, name text, active boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE matched_session public.auth_sessions%ROWTYPE;
BEGIN
  UPDATE public.auth_sessions
  SET last_seen_at=now(),idle_expires_at=LEAST(expires_at,now()+interval '30 minutes')
  WHERE token_jti=p_jti AND user_id=p_user_id AND revoked_at IS NULL
    AND expires_at>now() AND idle_expires_at>now()
  RETURNING * INTO matched_session;

  IF FOUND THEN
    RETURN QUERY SELECT u.email,u.name,u.active
      FROM public.users u WHERE u.id=matched_session.user_id;
    RETURN;
  END IF;

  RETURN QUERY SELECT u.email,u.name,false
    FROM public.auth_sessions s JOIN public.users u ON u.id=s.user_id
    WHERE s.token_jti=p_jti AND s.user_id=p_user_id
    LIMIT 1;
END
$$;

CREATE OR REPLACE FUNCTION public.soho_refresh_session(
  p_session_id uuid,
  p_current_token_hash text,
  p_next_token_hash text,
  p_next_access_jti uuid
)
RETURNS TABLE(status text, user_id uuid, email text, name text, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE current_session public.auth_sessions%ROWTYPE;
DECLARE current_token public.auth_session_refresh_tokens%ROWTYPE;
DECLARE active_user public.users%ROWTYPE;
BEGIN
  SELECT * INTO current_session FROM public.auth_sessions
  WHERE id=p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::uuid,NULL::text,NULL::text,NULL::timestamptz;
    RETURN;
  END IF;

  SELECT * INTO current_token FROM public.auth_session_refresh_tokens
  WHERE session_id=p_session_id AND token_hash=p_current_token_hash FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'invalid'::text,current_session.user_id,NULL::text,NULL::text,NULL::timestamptz;
    RETURN;
  END IF;

  IF current_token.consumed_at IS NOT NULL THEN
    UPDATE public.auth_sessions SET revoked_at=coalesce(revoked_at,now()) WHERE id=p_session_id;
    RETURN QUERY SELECT 'reused'::text,current_session.user_id,NULL::text,NULL::text,NULL::timestamptz;
    RETURN;
  END IF;

  IF current_session.revoked_at IS NOT NULL OR current_session.expires_at<=now() OR current_session.idle_expires_at<=now() THEN
    UPDATE public.auth_sessions SET revoked_at=coalesce(revoked_at,now()) WHERE id=p_session_id;
    RETURN QUERY SELECT 'expired'::text,current_session.user_id,NULL::text,NULL::text,NULL::timestamptz;
    RETURN;
  END IF;

  SELECT * INTO active_user FROM public.users WHERE id=current_session.user_id;
  IF NOT FOUND OR NOT active_user.active THEN
    UPDATE public.auth_sessions SET revoked_at=coalesce(revoked_at,now()) WHERE id=p_session_id;
    RETURN QUERY SELECT 'expired'::text,current_session.user_id,NULL::text,NULL::text,NULL::timestamptz;
    RETURN;
  END IF;

  UPDATE public.auth_session_refresh_tokens
  SET consumed_at=now(),replaced_by_hash=p_next_token_hash
  WHERE session_id=p_session_id AND token_hash=p_current_token_hash;
  INSERT INTO public.auth_session_refresh_tokens (session_id,token_hash)
  VALUES (p_session_id,p_next_token_hash);
  UPDATE public.auth_sessions
  SET token_jti=p_next_access_jti,last_seen_at=now(),idle_expires_at=LEAST(expires_at,now()+interval '30 minutes')
  WHERE id=p_session_id;

  RETURN QUERY SELECT 'rotated'::text,current_session.user_id,active_user.email,active_user.name,current_session.expires_at;
END
$$;

DROP FUNCTION IF EXISTS public.soho_revoke_session(uuid,uuid);
CREATE FUNCTION public.soho_revoke_session(p_session_id uuid,p_user_id uuid)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  UPDATE public.auth_sessions SET revoked_at=coalesce(revoked_at,now())
  WHERE id=p_session_id AND user_id=p_user_id
$$;

CREATE OR REPLACE FUNCTION public.soho_revoke_all_sessions(p_user_id uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE revoked_count integer;
BEGIN
  UPDATE public.auth_sessions SET revoked_at=coalesce(revoked_at,now())
  WHERE user_id=p_user_id AND revoked_at IS NULL;
  GET DIAGNOSTICS revoked_count = ROW_COUNT;
  RETURN revoked_count;
END
$$;

CREATE OR REPLACE FUNCTION public.soho_list_sessions(p_user_id uuid)
RETURNS TABLE(session_id uuid, device_label text, created_at timestamptz, last_seen_at timestamptz, expires_at timestamptz, idle_expires_at timestamptz, active boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT s.id,s.device_label,s.created_at,s.last_seen_at,s.expires_at,s.idle_expires_at,
    (s.revoked_at IS NULL AND s.expires_at>now() AND s.idle_expires_at>now() AND u.active)
  FROM public.auth_sessions s JOIN public.users u ON u.id=s.user_id
  WHERE s.user_id=p_user_id
  ORDER BY s.last_seen_at DESC
$$;

REVOKE ALL ON TABLE public.auth_session_refresh_tokens FROM PUBLIC,soho_app;
REVOKE ALL ON FUNCTION public.soho_create_session(uuid,uuid,timestamptz,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_session_user(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_refresh_session(uuid,text,text,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_revoke_session(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_revoke_all_sessions(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_list_sessions(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.soho_create_session(uuid,uuid,timestamptz,text,text) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_session_user(uuid,uuid) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_refresh_session(uuid,text,text,uuid) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_revoke_session(uuid,uuid) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_revoke_all_sessions(uuid) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_list_sessions(uuid) TO soho_app;
