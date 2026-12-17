INSERT INTO public.permissions(permission_key,resource_key,action_key,description)
VALUES('audit:read','audit','read','Search tenant security and business audit events')
ON CONFLICT(permission_key) DO UPDATE SET description=EXCLUDED.description;

INSERT INTO public.role_permissions(role_id,permission_key)
SELECT role_row.id,'audit:read'
FROM public.roles AS role_row
WHERE role_row.is_system AND role_row.role_key IN ('super_admin','admin')
ON CONFLICT DO NOTHING;

CREATE INDEX IF NOT EXISTS audit_events_search_scope_idx
  ON public.audit_events(organisation_id,workspace_id,action,module,entity,occurred_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS audit_events_search_text_idx
  ON public.audit_events USING gin(to_tsvector('simple',coalesce(action,'') || ' ' || coalesce(module,'') || ' ' || coalesce(entity,'') || ' ' || coalesce(summary,'')));

CREATE OR REPLACE FUNCTION public.soho_sanitize_audit_event()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  NEW.summary := left(coalesce(NEW.summary,''),300);
  NEW.summary := regexp_replace(NEW.summary,'soho_pat_[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}','[redacted]','gi');
  NEW.summary := regexp_replace(NEW.summary,'(password|passphrase|token|secret|api[_ -]?key|authorization|bearer|otp|recovery[_ -]?code)[[:space:]]*[:=][[:space:]]*[^[:space:],;]+','\1=[redacted]','gi');
  IF NEW.request_id IS NOT NULL AND NEW.request_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
    NEW.request_id := NULL;
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS audit_events_sanitize_insert ON public.audit_events;
CREATE TRIGGER audit_events_sanitize_insert BEFORE INSERT ON public.audit_events
FOR EACH ROW EXECUTE FUNCTION public.soho_sanitize_audit_event();

CREATE OR REPLACE FUNCTION public.soho_write_security_audit(
  p_user_id uuid,p_organisation_id uuid,p_action text,p_request_id text
)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE event_summary text; inserted_count integer := 0; scope_row record; event_actor uuid;
  previous_organisation text; previous_workspace text; safe_request_id text;
BEGIN
  IF p_action NOT IN (
    'login_success','login_failure','password_changed','password_recovered','password_recovery_failed',
    'recovery_codes_rotated','mfa_enabled','mfa_disabled','mfa_recovery_code_used','mfa_admin_reset',
    'new_device_login','session_revoked','sessions_revoked','api_token_created','api_token_revoked'
  ) THEN RAISE EXCEPTION 'unsupported security audit action'; END IF;
  event_summary := CASE p_action
    WHEN 'login_success' THEN 'Login succeeded.'
    WHEN 'login_failure' THEN 'Login failed.'
    WHEN 'password_changed' THEN 'Password changed.'
    WHEN 'password_recovered' THEN 'Password recovered.'
    WHEN 'password_recovery_failed' THEN 'Password recovery failed.'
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
  event_actor := CASE WHEN p_action IN ('login_failure','mfa_admin_reset') THEN NULL ELSE p_user_id END;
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

ALTER TABLE public.auth_security_events DROP CONSTRAINT IF EXISTS auth_security_events_event_type_check;
ALTER TABLE public.auth_security_events
  ADD CONSTRAINT auth_security_events_event_type_check CHECK(event_type IN (
    'recovery_codes_rotated','password_changed','password_recovered','password_recovery_failed',
    'mfa_enabled','mfa_disabled','mfa_recovery_code_used','mfa_admin_reset','new_device_login',
    'login_success','login_failure'
  ));

CREATE OR REPLACE FUNCTION public.soho_log_login_attempt(
  p_user_id uuid,p_organisation_id uuid,p_event_type text,p_email_digest text,
  p_source_ip inet,p_user_agent text,p_request_id text
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF p_event_type NOT IN ('login_success','login_failure') THEN RAISE EXCEPTION 'unsupported login audit event'; END IF;
  IF p_email_digest IS NULL OR p_email_digest !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'invalid account digest'; END IF;
  INSERT INTO public.auth_security_events(user_id,event_type,email_digest,source_ip,user_agent,request_id)
  VALUES(p_user_id,p_event_type,p_email_digest,p_source_ip,
    left(regexp_replace(coalesce(p_user_agent,''),'[[:cntrl:]]','','g'),200),
    CASE WHEN p_request_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN lower(p_request_id) ELSE NULL END);
  PERFORM public.soho_write_security_audit(p_user_id,p_organisation_id,p_event_type,p_request_id);
END
$$;

CREATE OR REPLACE FUNCTION public.soho_log_mfa_event(p_user_id uuid,p_event_type text,p_source_ip inet,p_user_agent text,p_request_id text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF p_event_type NOT IN ('mfa_enabled','mfa_disabled','mfa_recovery_code_used') THEN RAISE EXCEPTION 'invalid MFA event'; END IF;
  INSERT INTO public.auth_security_events(user_id,event_type,source_ip,user_agent,request_id)
  VALUES(p_user_id,p_event_type,p_source_ip,left(regexp_replace(coalesce(p_user_agent,''),'[[:cntrl:]]','','g'),200),
    CASE WHEN p_request_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN lower(p_request_id) ELSE NULL END);
  PERFORM public.soho_write_security_audit(p_user_id,NULL,p_event_type,p_request_id);
END
$$;

CREATE OR REPLACE FUNCTION public.soho_prevent_auth_security_event_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'authentication security events are append-only'; END IF;
  IF ROW(NEW.id,NEW.user_id,NEW.event_type,NEW.email_digest,NEW.user_agent,NEW.request_id,NEW.occurred_at,NEW.operator_label,NEW.details)
       IS DISTINCT FROM ROW(OLD.id,OLD.user_id,OLD.event_type,OLD.email_digest,OLD.user_agent,OLD.request_id,OLD.occurred_at,OLD.operator_label,OLD.details)
     OR OLD.source_ip IS NULL OR NEW.source_ip IS NOT NULL THEN
    RAISE EXCEPTION 'authentication security events are append-only; IP retention may only clear source_ip';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS auth_security_events_immutable ON public.auth_security_events;
CREATE TRIGGER auth_security_events_immutable BEFORE UPDATE OR DELETE ON public.auth_security_events
FOR EACH ROW EXECUTE FUNCTION public.soho_prevent_auth_security_event_mutation();

CREATE OR REPLACE FUNCTION public.soho_sanitize_auth_security_event()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  NEW.user_agent := left(regexp_replace(coalesce(NEW.user_agent,''),'[[:cntrl:]]','','g'),200);
  NEW.user_agent := regexp_replace(NEW.user_agent,'(password|passphrase|token|secret|api[_ -]?key|authorization|bearer|otp|recovery[_ -]?code)[[:space:]]*[:=][[:space:]]*[^[:space:],;]+','\1=[redacted]','gi');
  NEW.operator_label := left(regexp_replace(coalesce(NEW.operator_label,''),'[[:cntrl:]]','','g'),120);
  NEW.operator_label := regexp_replace(NEW.operator_label,'(password|passphrase|token|secret|api[_ -]?key|authorization|bearer|otp|recovery[_ -]?code)[[:space:]]*[:=][[:space:]]*[^[:space:],;]+','\1=[redacted]','gi');
  NEW.details := left(regexp_replace(coalesce(NEW.details,''),'[[:cntrl:]]','','g'),500);
  NEW.details := regexp_replace(NEW.details,'soho_pat_[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}','[redacted]','gi');
  NEW.details := regexp_replace(NEW.details,'(password|passphrase|token|secret|api[_ -]?key|authorization|bearer|otp|recovery[_ -]?code)[[:space:]]*[:=][[:space:]]*[^[:space:],;]+','\1=[redacted]','gi');
  IF NEW.request_id IS NOT NULL AND NEW.request_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN NEW.request_id := NULL; END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS auth_security_events_sanitize_insert ON public.auth_security_events;
CREATE TRIGGER auth_security_events_sanitize_insert BEFORE INSERT ON public.auth_security_events
FOR EACH ROW EXECUTE FUNCTION public.soho_sanitize_auth_security_event();

CREATE OR REPLACE FUNCTION public.soho_admin_reset_mfa(p_email text,p_operator text,p_reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE target uuid; event_request_id text := gen_random_uuid()::text;
BEGIN
  SELECT id INTO target FROM public.users WHERE lower(email)=lower(trim(p_email)) AND active FOR UPDATE;
  IF target IS NULL THEN RETURN false; END IF;
  UPDATE public.users SET mfa_enabled=false,mfa_secret=NULL,mfa_secret_ciphertext=NULL,recovery_code_hashes=ARRAY[]::text[],updated_at=now() WHERE id=target;
  UPDATE public.auth_sessions SET revoked_at=coalesce(revoked_at,now()) WHERE user_id=target AND revoked_at IS NULL;
  INSERT INTO public.auth_security_events(user_id,event_type,operator_label,details,request_id)
  VALUES(target,'mfa_admin_reset',left(trim(p_operator),120),'Operator-triggered MFA reset.',event_request_id);
  PERFORM public.soho_write_security_audit(target,NULL,'mfa_admin_reset',event_request_id);
  RETURN true;
END
$$;

REVOKE ALL ON FUNCTION public.soho_sanitize_audit_event() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_write_security_audit(uuid,uuid,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_log_login_attempt(uuid,uuid,text,text,inet,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_log_mfa_event(uuid,text,inet,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_prevent_auth_security_event_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_sanitize_auth_security_event() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_admin_reset_mfa(text,text,text) FROM PUBLIC,soho_app;
GRANT EXECUTE ON FUNCTION public.soho_write_security_audit(uuid,uuid,text,text) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_log_login_attempt(uuid,uuid,text,text,inet,text,text) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_log_mfa_event(uuid,text,inet,text,text) TO soho_app;
