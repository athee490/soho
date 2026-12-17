CREATE OR REPLACE FUNCTION public.soho_coarsen_ip(p_source_ip inet)
RETURNS inet
LANGUAGE sql IMMUTABLE
SET search_path=pg_catalog,public AS $$
  SELECT CASE
    WHEN p_source_ip IS NULL THEN NULL
    WHEN family(p_source_ip)=6 AND p_source_ip <<= inet '::ffff:0:0/96' THEN network(set_masklen(regexp_replace(host(p_source_ip),'^::ffff:','')::inet,24))
    WHEN family(p_source_ip)=4 THEN network(set_masklen(p_source_ip,LEAST(masklen(p_source_ip),24)))
    ELSE network(set_masklen(p_source_ip,LEAST(masklen(p_source_ip),48)))
  END
$$;

ALTER TABLE public.auth_sessions
  ADD COLUMN IF NOT EXISTS user_agent text CHECK (user_agent IS NULL OR length(user_agent)<=200),
  ADD COLUMN IF NOT EXISTS ip_coarse inet,
  ADD COLUMN IF NOT EXISTS device_key_hash text CHECK (device_key_hash IS NULL OR device_key_hash ~ '^[a-f0-9]{64}$');

ALTER TABLE public.auth_security_events DROP CONSTRAINT IF EXISTS auth_security_events_event_type_check;
ALTER TABLE public.auth_security_events
  ADD CONSTRAINT auth_security_events_event_type_check CHECK (event_type IN (
    'recovery_codes_rotated','password_changed','password_recovered','password_recovery_failed',
    'mfa_enabled','mfa_disabled','mfa_recovery_code_used','mfa_admin_reset','new_device_login'
  ));

-- Existing raw security-event IPs are retained for at most 30 days.
UPDATE public.auth_security_events SET source_ip=NULL WHERE occurred_at<now()-interval '30 days' AND source_ip IS NOT NULL;

CREATE OR REPLACE FUNCTION public.soho_redact_security_event_ips()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE changed integer;
BEGIN
  UPDATE public.auth_security_events SET source_ip=NULL
  WHERE occurred_at<now()-interval '30 days' AND source_ip IS NOT NULL;
  GET DIAGNOSTICS changed=ROW_COUNT;
  RETURN changed;
END
$$;

DROP FUNCTION IF EXISTS public.soho_create_session(uuid,uuid,timestamptz,text,text);
CREATE FUNCTION public.soho_create_session(
  p_user_id uuid,p_access_jti uuid,p_expires_at timestamptz,p_refresh_token_hash text,
  p_device_label text,p_user_agent text,p_source_ip inet,p_request_id text,p_device_key_hash text
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE new_session_id uuid; coarse_ip inet; clean_agent text; known_device boolean;
BEGIN
  coarse_ip := public.soho_coarsen_ip(p_source_ip);
  clean_agent := left(nullif(regexp_replace(coalesce(p_user_agent,''),'[[:cntrl:]]','','g'),''),200);
  SELECT p_device_key_hash IS NOT NULL AND EXISTS(
    SELECT 1 FROM public.auth_sessions AS previous
    WHERE previous.user_id=p_user_id AND previous.created_at>=now()-interval '90 days'
      AND previous.device_key_hash=p_device_key_hash
  ) INTO known_device;

  INSERT INTO public.auth_sessions(user_id,token_jti,expires_at,idle_expires_at,device_label,user_agent,ip_coarse,device_key_hash)
  VALUES(p_user_id,p_access_jti,p_expires_at,LEAST(p_expires_at,now()+interval '30 minutes'),
    left(coalesce(nullif(p_device_label,''),'Browser'),200),clean_agent,coarse_ip,p_device_key_hash)
  RETURNING id INTO new_session_id;
  INSERT INTO public.auth_session_refresh_tokens(session_id,token_hash) VALUES(new_session_id,p_refresh_token_hash);

  IF NOT known_device THEN
    INSERT INTO public.auth_security_events(user_id,event_type,source_ip,user_agent,request_id)
    VALUES(p_user_id,'new_device_login',coarse_ip,clean_agent,left(p_request_id,100));
  END IF;
  RETURN new_session_id;
END
$$;

DROP FUNCTION IF EXISTS public.soho_session_user(uuid,uuid);
CREATE FUNCTION public.soho_session_user(p_jti uuid,p_user_id uuid)
RETURNS TABLE(email text,name text,active boolean,mfa_enabled boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE matched_session public.auth_sessions%ROWTYPE;
BEGIN
  UPDATE public.auth_sessions
  SET last_seen_at=CASE WHEN last_seen_at<now()-interval '1 minute' THEN now() ELSE last_seen_at END,
      idle_expires_at=LEAST(expires_at,now()+interval '30 minutes')
  WHERE token_jti=p_jti AND user_id=p_user_id AND revoked_at IS NULL
    AND expires_at>now() AND idle_expires_at>now()
  RETURNING * INTO matched_session;
  IF FOUND THEN
    RETURN QUERY SELECT u.email,u.name,u.active,u.mfa_enabled FROM public.users AS u WHERE u.id=matched_session.user_id;
    RETURN;
  END IF;
  RETURN QUERY SELECT u.email,u.name,false,u.mfa_enabled FROM public.auth_sessions AS s
    JOIN public.users AS u ON u.id=s.user_id WHERE s.token_jti=p_jti AND s.user_id=p_user_id LIMIT 1;
END
$$;

DROP FUNCTION IF EXISTS public.soho_list_sessions(uuid);
CREATE FUNCTION public.soho_list_sessions(p_user_id uuid)
RETURNS TABLE(session_id uuid,device_label text,user_agent text,ip_coarse text,created_at timestamptz,last_seen_at timestamptz,expires_at timestamptz,idle_expires_at timestamptz,revoked_at timestamptz,active boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT s.id,s.device_label,s.user_agent,s.ip_coarse::text,s.created_at,s.last_seen_at,s.expires_at,s.idle_expires_at,s.revoked_at,
    (s.revoked_at IS NULL AND s.expires_at>now() AND s.idle_expires_at>now() AND u.active)
  FROM public.auth_sessions AS s JOIN public.users AS u ON u.id=s.user_id
  WHERE s.user_id=p_user_id ORDER BY s.last_seen_at DESC
$$;

CREATE OR REPLACE FUNCTION public.soho_list_security_events(p_user_id uuid)
RETURNS TABLE(event_id uuid,event_type text,occurred_at timestamptz,user_agent text,ip_coarse text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT event.id,event.event_type,event.occurred_at,event.user_agent,
    CASE WHEN event.event_type='new_device_login' THEN event.source_ip::text ELSE NULL END
  FROM public.auth_security_events AS event
  WHERE event.user_id=p_user_id AND event.occurred_at>=now()-interval '180 days'
  ORDER BY event.occurred_at DESC,event.id DESC LIMIT 100
$$;

CREATE OR REPLACE FUNCTION public.soho_login_is_new_device(p_user_id uuid,p_request_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_request_id IS NOT NULL AND EXISTS(
    SELECT 1 FROM public.auth_security_events AS event
    WHERE event.user_id=p_user_id AND event.event_type='new_device_login' AND event.request_id=p_request_id
  )
$$;

CREATE TABLE public.user_api_tokens(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK(length(btrim(name)) BETWEEN 2 AND 80),
  token_hash text NOT NULL UNIQUE CHECK(token_hash ~ '^[a-f0-9]{64}$'),
  token_prefix text NOT NULL CHECK(length(token_prefix)<=100),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  last_used_at timestamptz,
  revoked_at timestamptz,
  UNIQUE(user_id,name),
  CHECK(expires_at>created_at AND expires_at<=created_at+interval '366 days')
);
CREATE INDEX user_api_tokens_active_idx ON public.user_api_tokens(user_id,expires_at) WHERE revoked_at IS NULL;
ALTER TABLE public.user_api_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_api_tokens FROM PUBLIC,soho_app;

CREATE OR REPLACE FUNCTION public.soho_create_api_token(p_token_id uuid,p_user_id uuid,p_name text,p_token_hash text,p_token_prefix text,p_expires_at timestamptz)
RETURNS TABLE(id uuid,name text,token_prefix text,created_at timestamptz,expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.users AS u WHERE u.id=p_user_id AND u.active)
    OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_expires_at<=now() OR p_expires_at>now()+interval '366 days'
    OR (SELECT count(*) FROM public.user_api_tokens AS t WHERE t.user_id=p_user_id AND t.revoked_at IS NULL AND t.expires_at>now())>=20 THEN RETURN; END IF;
  RETURN QUERY INSERT INTO public.user_api_tokens(id,user_id,name,token_hash,token_prefix,expires_at)
    VALUES(p_token_id,p_user_id,btrim(p_name),p_token_hash,p_token_prefix,p_expires_at)
    RETURNING user_api_tokens.id,user_api_tokens.name,user_api_tokens.token_prefix,user_api_tokens.created_at,user_api_tokens.expires_at;
END
$$;

CREATE OR REPLACE FUNCTION public.soho_list_api_tokens(p_user_id uuid)
RETURNS TABLE(id uuid,name text,token_prefix text,created_at timestamptz,expires_at timestamptz,last_used_at timestamptz,active boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT token.id,token.name,token.token_prefix,token.created_at,token.expires_at,token.last_used_at,
    (token.revoked_at IS NULL AND token.expires_at>now() AND account.active)
  FROM public.user_api_tokens AS token JOIN public.users AS account ON account.id=token.user_id
  WHERE token.user_id=p_user_id ORDER BY token.created_at DESC
$$;

CREATE OR REPLACE FUNCTION public.soho_auth_api_token(p_token_id uuid,p_token_hash text)
RETURNS TABLE(user_id uuid,email text,name text,mfa_enabled boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE matched_user uuid;
BEGIN
  UPDATE public.user_api_tokens AS token SET last_used_at=now()
  FROM public.users AS account
  WHERE token.id=p_token_id AND token.token_hash=p_token_hash AND token.revoked_at IS NULL
    AND token.expires_at>now() AND account.id=token.user_id AND account.active
  RETURNING token.user_id INTO matched_user;
  IF matched_user IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT account.id,account.email,account.name,account.mfa_enabled FROM public.users AS account WHERE account.id=matched_user AND account.active;
END
$$;

CREATE OR REPLACE FUNCTION public.soho_revoke_api_token(p_user_id uuid,p_token_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE changed integer;
BEGIN
  UPDATE public.user_api_tokens SET revoked_at=coalesce(revoked_at,now())
  WHERE id=p_token_id AND user_id=p_user_id AND revoked_at IS NULL;
  GET DIAGNOSTICS changed=ROW_COUNT;
  RETURN changed>0;
END
$$;

REVOKE ALL ON FUNCTION public.soho_create_session(uuid,uuid,timestamptz,text,text,text,inet,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_session_user(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_list_sessions(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_list_security_events(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_login_is_new_device(uuid,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_redact_security_event_ips() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_create_api_token(uuid,uuid,text,text,text,timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_list_api_tokens(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_auth_api_token(uuid,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_revoke_api_token(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.soho_create_session(uuid,uuid,timestamptz,text,text,text,inet,text,text) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_session_user(uuid,uuid) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_list_sessions(uuid) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_list_security_events(uuid) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_login_is_new_device(uuid,text) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_redact_security_event_ips() TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_create_api_token(uuid,uuid,text,text,text,timestamptz) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_list_api_tokens(uuid) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_auth_api_token(uuid,text) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_revoke_api_token(uuid,uuid) TO soho_app;
