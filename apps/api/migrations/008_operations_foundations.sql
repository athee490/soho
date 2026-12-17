CREATE TABLE IF NOT EXISTS file_objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organisation_id uuid NOT NULL, workspace_id uuid NOT NULL,
  object_key uuid NOT NULL, version integer NOT NULL DEFAULT 1 CHECK (version > 0), original_name text NOT NULL,
  mime_type text NOT NULL, byte_size bigint NOT NULL CHECK (byte_size >= 0), sha256 text NOT NULL,
  scan_status text NOT NULL DEFAULT 'pending' CHECK (scan_status IN ('pending','scanning','clean','infected','error','quarantined')),
  scan_detail text, created_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, object_key, version), FOREIGN KEY (organisation_id, workspace_id) REFERENCES workspaces(organisation_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS file_objects_scope_idx ON file_objects (organisation_id, workspace_id, created_at DESC);
ALTER TABLE file_objects ENABLE ROW LEVEL SECURITY; ALTER TABLE file_objects FORCE ROW LEVEL SECURITY;
CREATE POLICY file_objects_tenant_policy ON file_objects USING (organisation_id = nullif(current_setting('app.organisation_id', true), '')::uuid AND workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK (organisation_id = nullif(current_setting('app.organisation_id', true), '')::uuid AND workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON file_objects TO soho_app;

CREATE TABLE IF NOT EXISTS durable_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text NOT NULL, payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','leased','succeeded','failed','dead_letter')),
  idempotency_key text UNIQUE, attempts integer NOT NULL DEFAULT 0, max_attempts integer NOT NULL DEFAULT 5,
  scheduled_at timestamptz NOT NULL DEFAULT now(), lease_until timestamptz, last_error text, trace_id text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS durable_jobs_claim_idx ON durable_jobs (status, scheduled_at, lease_until);
GRANT SELECT, INSERT, UPDATE ON durable_jobs TO soho_app;

CREATE TABLE IF NOT EXISTS backup_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), reason text NOT NULL, archive_path text, manifest jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL CHECK (status IN ('running','verified','invalid','restored')), checksum text, started_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz
);
GRANT SELECT, INSERT, UPDATE ON backup_runs TO soho_app;
