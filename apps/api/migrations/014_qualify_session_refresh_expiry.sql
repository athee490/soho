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
  UPDATE public.auth_sessions AS s
  SET token_jti=p_next_access_jti,last_seen_at=now(),idle_expires_at=LEAST(s.expires_at,now()+interval '30 minutes')
  WHERE s.id=p_session_id;

  RETURN QUERY SELECT 'rotated'::text,current_session.user_id,active_user.email,active_user.name,current_session.expires_at;
END
$$;
