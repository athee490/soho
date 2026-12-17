CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  recipient_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  source_module text NOT NULL,
  source_entity text NOT NULL,
  source_record_id uuid,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 500),
  link text,
  idempotency_key text NOT NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organisation_id, workspace_id) REFERENCES workspaces(organisation_id, id) ON DELETE CASCADE,
  UNIQUE (recipient_user_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS notifications_recipient_idx
  ON notifications (organisation_id, workspace_id, recipient_user_id, created_at DESC)
  WHERE read_at IS NULL;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notifications_tenant_policy ON notifications;
CREATE POLICY notifications_tenant_policy ON notifications
  USING (organisation_id = nullif(current_setting('app.organisation_id', true), '')::uuid AND workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (organisation_id = nullif(current_setting('app.organisation_id', true), '')::uuid AND workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON notifications TO soho_app;
