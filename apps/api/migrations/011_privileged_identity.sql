ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS recovery_code_hashes text[] NOT NULL DEFAULT ARRAY[]::text[];
DROP FUNCTION IF EXISTS soho_login_user(text);
CREATE FUNCTION soho_login_user(p_email text)
RETURNS TABLE(id uuid, email text, name text, password_hash text, active boolean, mfa_enabled boolean, mfa_secret text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT u.id,u.email,u.name,u.password_hash,u.active,u.mfa_enabled,u.mfa_secret FROM public.users u WHERE u.email=lower(p_email) LIMIT 1 $$;
CREATE OR REPLACE FUNCTION soho_set_mfa(p_user_id uuid,p_secret text,p_enabled boolean,p_recovery_code_hashes text[])
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$ UPDATE public.users SET mfa_secret=p_secret,mfa_enabled=p_enabled,recovery_code_hashes=p_recovery_code_hashes,updated_at=now() WHERE id=p_user_id $$;
CREATE OR REPLACE FUNCTION soho_consume_recovery_code(p_user_id uuid,p_code_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$ DECLARE found boolean; BEGIN SELECT p_code_hash=ANY(recovery_code_hashes) INTO found FROM public.users WHERE id=p_user_id FOR UPDATE; IF coalesce(found,false) THEN UPDATE public.users SET recovery_code_hashes=array_remove(recovery_code_hashes,p_code_hash),updated_at=now() WHERE id=p_user_id; END IF; RETURN coalesce(found,false); END $$;
CREATE OR REPLACE FUNCTION soho_reset_password(p_email text,p_password_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$ DECLARE target uuid; BEGIN SELECT id INTO target FROM public.users WHERE email=lower(p_email) FOR UPDATE; IF target IS NULL THEN RETURN false; END IF; UPDATE public.users SET password_hash=p_password_hash,active=true,updated_at=now() WHERE id=target; UPDATE public.auth_sessions SET revoked_at=now() WHERE user_id=target AND revoked_at IS NULL; RETURN true; END $$;
REVOKE ALL ON FUNCTION soho_login_user(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION soho_login_user(text) TO soho_app;
GRANT EXECUTE ON FUNCTION soho_set_mfa(uuid,text,boolean,text[]) TO soho_app;
GRANT EXECUTE ON FUNCTION soho_consume_recovery_code(uuid,text) TO soho_app;
GRANT EXECUTE ON FUNCTION soho_reset_password(text,text) TO soho_app;
