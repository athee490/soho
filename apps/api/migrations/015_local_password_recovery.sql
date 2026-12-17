CREATE TABLE IF NOT EXISTS public.account_recovery_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  code_hash text NOT NULL UNIQUE CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '365 days'),
  consumed_at timestamptz,
  CHECK (expires_at > issued_at)
);
CREATE INDEX IF NOT EXISTS account_recovery_codes_user_idx ON public.account_recovery_codes(user_id, expires_at) WHERE consumed_at IS NULL;

CREATE TABLE IF NOT EXISTS public.auth_security_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (event_type IN ('recovery_codes_rotated','password_changed','password_recovered','password_recovery_failed')),
  email_digest text CHECK (email_digest IS NULL OR email_digest ~ '^[a-f0-9]{64}$'),
  source_ip inet,
  user_agent text CHECK (user_agent IS NULL OR length(user_agent) <= 200),
  request_id text CHECK (request_id IS NULL OR length(request_id) <= 100),
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_security_events_user_time_idx ON public.auth_security_events(user_id, occurred_at DESC);
REVOKE ALL ON public.account_recovery_codes, public.auth_security_events FROM PUBLIC, soho_app;

CREATE OR REPLACE FUNCTION public.soho_rotate_account_recovery_codes(
  p_user_id uuid, p_code_hashes text[], p_request_id text, p_source_ip inet, p_user_agent text
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE code_hash text;
BEGIN
  IF coalesce(array_length(p_code_hashes,1),0) <> 10
     OR (SELECT count(DISTINCT code_hash) FROM unnest(p_code_hashes) AS codes(code_hash)) <> 10
     OR EXISTS (SELECT 1 FROM unnest(p_code_hashes) AS codes(code_hash) WHERE code_hash !~ '^[a-f0-9]{64}$') THEN
    RAISE EXCEPTION 'invalid recovery code batch';
  END IF;
  PERFORM 1 FROM public.users WHERE id=p_user_id AND active=true FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'account is unavailable'; END IF;
  DELETE FROM public.account_recovery_codes WHERE user_id=p_user_id;
  FOREACH code_hash IN ARRAY p_code_hashes LOOP
    INSERT INTO public.account_recovery_codes(user_id,code_hash,expires_at) VALUES (p_user_id,code_hash,now()+interval '365 days');
  END LOOP;
  INSERT INTO public.auth_security_events(user_id,event_type,source_ip,user_agent,request_id)
  VALUES (p_user_id,'recovery_codes_rotated',p_source_ip,left(p_user_agent,200),left(p_request_id,100));
END
$$;

CREATE OR REPLACE FUNCTION public.soho_recover_account(
  p_email text, p_code_hash text, p_password_hash text, p_email_digest text,
  p_request_id text, p_source_ip inet, p_user_agent text
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE target_user_id uuid;
DECLARE consumed_id uuid;
BEGIN
  SELECT id INTO target_user_id FROM public.users WHERE email=lower(p_email) AND active=true FOR UPDATE;
  IF target_user_id IS NOT NULL AND p_code_hash ~ '^[a-f0-9]{64}$' THEN
    UPDATE public.account_recovery_codes
    SET consumed_at=now()
    WHERE user_id=target_user_id AND code_hash=p_code_hash AND consumed_at IS NULL AND expires_at>now()
    RETURNING id INTO consumed_id;
    IF consumed_id IS NOT NULL THEN
      UPDATE public.users SET password_hash=p_password_hash,updated_at=now() WHERE id=target_user_id;
      UPDATE public.auth_sessions SET revoked_at=coalesce(revoked_at,now()) WHERE user_id=target_user_id AND revoked_at IS NULL;
      INSERT INTO public.auth_security_events(user_id,event_type,source_ip,user_agent,request_id)
      VALUES (target_user_id,'password_recovered',p_source_ip,left(p_user_agent,200),left(p_request_id,100));
      RETURN true;
    END IF;
  END IF;
  INSERT INTO public.auth_security_events(event_type,email_digest,source_ip,user_agent,request_id)
  VALUES ('password_recovery_failed',p_email_digest,p_source_ip,left(p_user_agent,200),left(p_request_id,100));
  RETURN false;
END
$$;

CREATE OR REPLACE FUNCTION public.soho_change_account_password(
  p_user_id uuid, p_expected_hash text, p_new_hash text,
  p_request_id text, p_source_ip inet, p_user_agent text
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE changed integer;
BEGIN
  UPDATE public.users SET password_hash=p_new_hash,updated_at=now()
  WHERE id=p_user_id AND active=true AND password_hash=p_expected_hash;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed=0 THEN RETURN false; END IF;
  UPDATE public.auth_sessions SET revoked_at=coalesce(revoked_at,now()) WHERE user_id=p_user_id AND revoked_at IS NULL;
  INSERT INTO public.auth_security_events(user_id,event_type,source_ip,user_agent,request_id)
  VALUES (p_user_id,'password_changed',p_source_ip,left(p_user_agent,200),left(p_request_id,100));
  RETURN true;
END
$$;

CREATE OR REPLACE FUNCTION public.soho_upgrade_password_hash(p_user_id uuid, p_expected_hash text, p_new_hash text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  WITH changed AS (
    UPDATE public.users SET password_hash=p_new_hash,updated_at=now()
    WHERE id=p_user_id AND password_hash=p_expected_hash AND active=true
    RETURNING 1
  ) SELECT EXISTS(SELECT 1 FROM changed)
$$;

REVOKE ALL ON FUNCTION public.soho_rotate_account_recovery_codes(uuid,text[],text,inet,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_recover_account(text,text,text,text,text,inet,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_change_account_password(uuid,text,text,text,inet,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_upgrade_password_hash(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.soho_rotate_account_recovery_codes(uuid,text[],text,inet,text) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_recover_account(text,text,text,text,text,inet,text) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_change_account_password(uuid,text,text,text,inet,text) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_upgrade_password_hash(uuid,text,text) TO soho_app;
