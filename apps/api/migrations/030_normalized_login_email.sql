CREATE OR REPLACE FUNCTION public.soho_login_user(p_email text)
RETURNS TABLE(
  id uuid,
  email text,
  name text,
  password_hash text,
  active boolean,
  mfa_enabled boolean,
  mfa_secret text,
  mfa_secret_ciphertext text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT u.id,u.email,u.name,u.password_hash,u.active,u.mfa_enabled,u.mfa_secret,u.mfa_secret_ciphertext
  FROM public.users u
  WHERE u.email=lower(btrim(p_email))
  LIMIT 1
$$;
