CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  name text NOT NULL,
  password_hash text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_email_lowercase CHECK (email = lower(email))
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users (email);

CREATE TABLE IF NOT EXISTS organisations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  active boolean NOT NULL DEFAULT true,
  settings jsonb NOT NULL DEFAULT '{"currency":"INR","timeZone":"Asia/Kolkata","gstEnabled":true,"defaultGstRate":18,"taxMode":"CGST_SGST","financialYearStartMonth":4}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  name text NOT NULL,
  slug text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, slug),
  UNIQUE (organisation_id, id)
);
CREATE TABLE IF NOT EXISTS branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  name text NOT NULL,
  state_code char(2),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organisation_id, workspace_id) REFERENCES workspaces(organisation_id, id) ON DELETE CASCADE,
  UNIQUE (workspace_id, id),
  UNIQUE (organisation_id, workspace_id, id)
);
CREATE TABLE IF NOT EXISTS memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organisation_id uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('super_admin','admin','manager','accountant','sales','employee','support_agent','viewer')),
  branch_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, organisation_id, workspace_id),
  FOREIGN KEY (organisation_id, workspace_id) REFERENCES workspaces(organisation_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS memberships_user_idx ON memberships (user_id, active);

CREATE TABLE IF NOT EXISTS auth_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_jti uuid NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_sessions_active_idx ON auth_sessions (token_jti, expires_at) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS business_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  branch_id uuid,
  module text NOT NULL CHECK (module IN ('books','crm','people','inventory','desk','projects','cliq','mail','files')),
  entity text NOT NULL,
  record_key text,
  data jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL REFERENCES users(id),
  updated_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  FOREIGN KEY (organisation_id, workspace_id) REFERENCES workspaces(organisation_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, workspace_id, branch_id) REFERENCES branches(organisation_id, workspace_id, id)
);
CREATE INDEX IF NOT EXISTS business_records_scope_idx ON business_records (organisation_id, workspace_id, module, entity, updated_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS business_records_key_idx ON business_records (organisation_id, workspace_id, module, entity, record_key) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS business_records_json_gin_idx ON business_records USING gin (data jsonb_path_ops) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS business_records_lead_email_unique ON business_records (organisation_id, workspace_id, lower(data->>'email')) WHERE module = 'crm' AND entity = 'lead' AND data ? 'email' AND coalesce(data->>'email','') <> '' AND deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS business_records_catalogue_sku_unique ON business_records (organisation_id, workspace_id, lower(data->>'sku')) WHERE module IN ('books','inventory') AND entity = 'item' AND data ? 'sku' AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS organisation_settings (
  organisation_id uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  version integer NOT NULL DEFAULT 1,
  updated_by uuid NOT NULL REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organisation_id, workspace_id),
  FOREIGN KEY (organisation_id, workspace_id) REFERENCES workspaces(organisation_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL,
  module text NOT NULL,
  entity text NOT NULL,
  record_id uuid,
  summary text NOT NULL,
  request_id text,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organisation_id, workspace_id) REFERENCES workspaces(organisation_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS audit_events_scope_time_idx ON audit_events (organisation_id, workspace_id, occurred_at DESC);
CREATE OR REPLACE FUNCTION prevent_audit_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit events are append-only';
END;
$$;
DROP TRIGGER IF EXISTS audit_events_immutable ON audit_events;
CREATE TRIGGER audit_events_immutable BEFORE UPDATE OR DELETE ON audit_events FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();

ALTER TABLE business_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_records FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS business_records_tenant_policy ON business_records;
CREATE POLICY business_records_tenant_policy ON business_records
  USING (organisation_id = nullif(current_setting('app.organisation_id', true), '')::uuid AND workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (organisation_id = nullif(current_setting('app.organisation_id', true), '')::uuid AND workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
ALTER TABLE organisation_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE organisation_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS organisation_settings_tenant_policy ON organisation_settings;
CREATE POLICY organisation_settings_tenant_policy ON organisation_settings
  USING (organisation_id = nullif(current_setting('app.organisation_id', true), '')::uuid AND workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (organisation_id = nullif(current_setting('app.organisation_id', true), '')::uuid AND workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS audit_events_tenant_policy ON audit_events;
CREATE POLICY audit_events_tenant_policy ON audit_events
  USING (organisation_id = nullif(current_setting('app.organisation_id', true), '')::uuid AND workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (organisation_id = nullif(current_setting('app.organisation_id', true), '')::uuid AND workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
