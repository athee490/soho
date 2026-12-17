ALTER TABLE auth_sessions ADD COLUMN IF NOT EXISTS idle_expires_at timestamptz;
UPDATE auth_sessions SET idle_expires_at = LEAST(expires_at, now() + interval '30 minutes') WHERE idle_expires_at IS NULL;
ALTER TABLE auth_sessions ALTER COLUMN idle_expires_at SET NOT NULL;
CREATE INDEX IF NOT EXISTS auth_sessions_idle_idx ON auth_sessions (idle_expires_at) WHERE revoked_at IS NULL;

CREATE OR REPLACE FUNCTION soho_session_user(p_jti uuid, p_user_id uuid)
RETURNS TABLE(email text, name text, active boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT u.email, u.name, (u.active AND s.revoked_at IS NULL AND s.expires_at > now() AND s.idle_expires_at > now()) AS active
  FROM public.auth_sessions s JOIN public.users u ON u.id = s.user_id
  WHERE s.token_jti = p_jti AND s.user_id = p_user_id LIMIT 1
$$;

CREATE OR REPLACE FUNCTION soho_create_session(p_user_id uuid, p_jti uuid, p_expires_at timestamptz)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  INSERT INTO public.auth_sessions (user_id, token_jti, expires_at, idle_expires_at)
  VALUES (p_user_id, p_jti, p_expires_at, LEAST(p_expires_at, now() + interval '30 minutes'))
$$;
