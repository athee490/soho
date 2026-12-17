ALTER TABLE deployment_domains
  ADD COLUMN IF NOT EXISTS is_primary boolean NOT NULL DEFAULT false;

ALTER TABLE deployment_domains DROP CONSTRAINT IF EXISTS deployment_domains_hostname_check;
ALTER TABLE deployment_domains ADD CONSTRAINT deployment_domains_hostname_check
  CHECK (hostname = lower(hostname) AND hostname !~ '[/:[:space:]]' AND position(chr(92) in hostname) = 0);

CREATE UNIQUE INDEX IF NOT EXISTS deployment_domains_single_primary_idx
  ON deployment_domains (is_primary)
  WHERE is_primary;

DROP POLICY IF EXISTS deployment_domains_tenant_access ON deployment_domains;
CREATE POLICY deployment_domains_tenant_access
  ON deployment_domains
  FOR ALL
  TO soho_app
  USING (organisation_id = NULLIF(current_setting('app.organisation_id', true), '')::uuid)
  WITH CHECK (organisation_id = NULLIF(current_setting('app.organisation_id', true), '')::uuid);

CREATE OR REPLACE FUNCTION soho_resolve_deployment_domain(p_hostname text, p_primary_hostname text)
RETURNS TABLE(organisation_id uuid, is_primary boolean, verified_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT d.organisation_id, d.is_primary, d.verified_at
  FROM public.deployment_domains d
  WHERE d.hostname = p_hostname
    AND d.active
    AND ((d.is_primary AND d.hostname = p_primary_hostname)
      OR (NOT d.is_primary AND d.verified_at IS NOT NULL))
  LIMIT 1
$$;

REVOKE ALL ON FUNCTION soho_resolve_deployment_domain(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION soho_resolve_deployment_domain(text,text) TO soho_app;
