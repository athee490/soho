CREATE OR REPLACE FUNCTION public.soho_upgrade_legacy_mfa_secret(p_user_id uuid,p_expected_secret text,p_ciphertext text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE changed integer;
BEGIN
  IF p_ciphertext IS NULL OR p_ciphertext !~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' THEN RETURN false; END IF;
  UPDATE public.users SET mfa_secret=NULL,mfa_secret_ciphertext=p_ciphertext,updated_at=now()
  WHERE id=p_user_id AND active=true AND mfa_enabled=true AND mfa_secret=p_expected_secret AND mfa_secret_ciphertext IS NULL;
  GET DIAGNOSTICS changed=ROW_COUNT;
  RETURN changed=1;
END
$$;
REVOKE ALL ON FUNCTION public.soho_upgrade_legacy_mfa_secret(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.soho_upgrade_legacy_mfa_secret(uuid,text,text) TO soho_app;
