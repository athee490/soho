CREATE TABLE IF NOT EXISTS install_state (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  owner_user_id uuid REFERENCES users(id) ON DELETE RESTRICT,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO install_state (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS deployment_domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  hostname text NOT NULL UNIQUE,
  verified_at timestamptz,
  verification_token_digest text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (hostname = lower(hostname) AND hostname !~ '[/:\\s]')
);
CREATE INDEX IF NOT EXISTS deployment_domains_active_host_idx ON deployment_domains (hostname) WHERE active AND verified_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  inviter_user_id uuid NOT NULL REFERENCES users(id),
  email text,
  token_digest text NOT NULL UNIQUE,
  role text NOT NULL CHECK (role IN ('admin','manager','accountant','sales','employee','support_agent','viewer')),
  branch_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  expires_at timestamptz NOT NULL,
  max_uses integer NOT NULL DEFAULT 1 CHECK (max_uses BETWEEN 1 AND 10),
  uses integer NOT NULL DEFAULT 0 CHECK (uses >= 0),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organisation_id, workspace_id) REFERENCES workspaces(organisation_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS invitations_scope_idx ON invitations (organisation_id, workspace_id, created_at DESC);

ALTER TABLE install_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE deployment_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE invitations ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON install_state, deployment_domains, invitations TO soho_app;
