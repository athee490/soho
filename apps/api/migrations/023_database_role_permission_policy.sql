CREATE TABLE roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid REFERENCES organisations(id) ON DELETE CASCADE,
  role_key text NOT NULL CHECK (role_key ~ '^[a-z][a-z0-9_]{1,63}$'),
  display_name text NOT NULL,
  is_system boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((is_system AND organisation_id IS NULL) OR (NOT is_system AND organisation_id IS NOT NULL))
);
CREATE UNIQUE INDEX roles_system_key_uq ON roles(role_key) WHERE is_system;
CREATE UNIQUE INDEX roles_organisation_key_uq ON roles(organisation_id, role_key) WHERE NOT is_system;

CREATE TABLE permissions (
  permission_key text PRIMARY KEY CHECK (permission_key ~ '^[a-z][a-z0-9_]*:[a-z][a-z0-9_-]*$'),
  resource_key text NOT NULL,
  action_key text NOT NULL,
  description text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (permission_key = resource_key || ':' || action_key)
);

CREATE TABLE role_permissions (
  role_id uuid NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_key text NOT NULL REFERENCES permissions(permission_key) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(role_id, permission_key)
);

CREATE TABLE user_permission_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  permission_key text NOT NULL REFERENCES permissions(permission_key) ON DELETE CASCADE,
  effect text NOT NULL CHECK (effect IN ('allow','deny')),
  branch_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  expires_at timestamptz,
  granted_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  revoked_at timestamptz,
  revoked_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  request_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id, organisation_id, workspace_id) REFERENCES memberships(user_id, organisation_id, workspace_id) ON DELETE CASCADE,
  CHECK (cardinality(branch_ids) <= 50)
);
CREATE INDEX user_permission_grants_effective_idx ON user_permission_grants(user_id, organisation_id, workspace_id, permission_key) WHERE revoked_at IS NULL;

ALTER TABLE roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_permission_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON roles, permissions, role_permissions, user_permission_grants FROM PUBLIC, soho_app;

INSERT INTO roles(role_key, display_name, is_system) VALUES
  ('super_admin','Organisation owner',true),
  ('admin','Administrator',true),
  ('manager','Manager',true),
  ('accountant','Accountant',true),
  ('sales','Sales',true),
  ('employee','Employee',true),
  ('support_agent','Support agent',true),
  ('viewer','Viewer',true);

INSERT INTO permissions(permission_key, resource_key, action_key, description)
SELECT permission_key, split_part(permission_key, ':', 1), split_part(permission_key, ':', 2), 'System-managed permission'
FROM (
  SELECT module || ':' || action AS permission_key
  FROM unnest(ARRAY['home','books','crm','people','inventory','desk','projects','cliq','mail','reports','calendar','files','settings']::text[]) AS modules(module)
  CROSS JOIN unnest(ARRAY['read','create','update','delete','approve','export']::text[]) AS actions(action)
  UNION ALL
  SELECT permission_key FROM unnest(ARRAY[
    'people:payroll-read',
    'people:payroll-create',
    'crm:handoff',
    'crm:convert',
    'settings:manage-members',
    'settings:manage-domains',
    'settings:manage-organisation',
    'settings:manage-permissions'
  ]::text[]) AS special(permission_key)
) AS catalogue
ON CONFLICT (permission_key) DO NOTHING;

INSERT INTO role_permissions(role_id, permission_key)
SELECT role_row.id, permission_row.permission_key
FROM roles AS role_row
CROSS JOIN permissions AS permission_row
WHERE role_row.is_system AND role_row.role_key IN ('super_admin','admin')
ON CONFLICT DO NOTHING;

WITH assignments(role_key, permission_list) AS (
  VALUES
    ('manager','home:read,books:read,crm:read,people:read,inventory:read,desk:read,projects:read,cliq:read,mail:read,reports:read,calendar:read,files:read,settings:read,people:approve,people:update,people:payroll-read,people:payroll-create,desk:update,projects:update,crm:update,crm:handoff,crm:convert,inventory:update,inventory:create'),
    ('accountant','home:read,books:read,inventory:read,reports:read,files:read,books:create,books:update,books:approve,books:export'),
    ('sales','home:read,crm:read,books:read,projects:read,cliq:read,mail:read,calendar:read,files:read,crm:create,crm:update,crm:handoff,crm:convert'),
    ('employee','home:read,people:read,projects:read,cliq:read,mail:read,calendar:read,files:read,people:create,projects:update'),
    ('support_agent','home:read,crm:read,desk:read,cliq:read,mail:read,calendar:read,files:read,desk:create,desk:update'),
    ('viewer','home:read,books:read,crm:read,people:read,inventory:read,desk:read,projects:read,cliq:read,mail:read,reports:read,calendar:read,files:read,settings:read')
)
INSERT INTO role_permissions(role_id, permission_key)
SELECT role_row.id, permission_row
FROM assignments
JOIN roles AS role_row ON role_row.role_key = assignments.role_key AND role_row.is_system
CROSS JOIN LATERAL unnest(string_to_array(assignments.permission_list, ',')) AS permission_row
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.soho_effective_permissions(
  p_organisation_id uuid,
  p_workspace_id uuid,
  p_user_id uuid,
  p_branch_id uuid DEFAULT NULL
)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  WITH active_membership AS (
    SELECT membership.role, membership.branch_ids
    FROM public.memberships AS membership
    JOIN public.organisations AS organisation
      ON organisation.id = membership.organisation_id AND organisation.active
    JOIN public.workspaces AS workspace
      ON workspace.id = membership.workspace_id AND workspace.organisation_id = membership.organisation_id AND workspace.active
    WHERE membership.user_id = p_user_id
      AND membership.organisation_id = p_organisation_id
      AND membership.workspace_id = p_workspace_id
      AND membership.active
      AND (p_branch_id IS NULL OR cardinality(membership.branch_ids) = 0 OR p_branch_id = ANY(membership.branch_ids))
  ), selected_role AS (
    SELECT role_row.id
    FROM public.roles AS role_row
    JOIN active_membership ON active_membership.role = role_row.role_key
    WHERE role_row.active
      AND (role_row.organisation_id IS NULL OR role_row.organisation_id = p_organisation_id)
    ORDER BY role_row.organisation_id NULLS LAST
    LIMIT 1
  ), role_permissions_effective AS (
    SELECT role_permission.permission_key
    FROM public.role_permissions AS role_permission
    JOIN selected_role ON selected_role.id = role_permission.role_id
  ), user_allow_grants AS (
    SELECT grant_row.permission_key
    FROM public.user_permission_grants AS grant_row
    JOIN active_membership ON true
    WHERE grant_row.user_id = p_user_id
      AND grant_row.organisation_id = p_organisation_id
      AND grant_row.workspace_id = p_workspace_id
      AND grant_row.effect = 'allow'
      AND grant_row.revoked_at IS NULL
      AND (grant_row.expires_at IS NULL OR grant_row.expires_at > now())
      AND (cardinality(grant_row.branch_ids) = 0 OR (p_branch_id IS NOT NULL AND p_branch_id = ANY(grant_row.branch_ids)))
  ), user_deny_grants AS (
    SELECT grant_row.permission_key
    FROM public.user_permission_grants AS grant_row
    JOIN active_membership ON true
    WHERE grant_row.user_id = p_user_id
      AND grant_row.organisation_id = p_organisation_id
      AND grant_row.workspace_id = p_workspace_id
      AND grant_row.effect = 'deny'
      AND grant_row.revoked_at IS NULL
      AND (grant_row.expires_at IS NULL OR grant_row.expires_at > now())
      AND (cardinality(grant_row.branch_ids) = 0 OR (p_branch_id IS NOT NULL AND p_branch_id = ANY(grant_row.branch_ids)))
  ), positive_permissions AS (
    SELECT permission_key FROM role_permissions_effective
    UNION
    SELECT permission_key FROM user_allow_grants
  ), final_permissions AS (
    SELECT permission_key FROM positive_permissions
    EXCEPT
    SELECT permission_key FROM user_deny_grants
  )
  SELECT COALESCE(array_agg(permission_key ORDER BY permission_key), ARRAY[]::text[])
  FROM final_permissions;
$$;

REVOKE ALL ON FUNCTION public.soho_effective_permissions(uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.soho_effective_permissions(uuid,uuid,uuid,uuid) TO soho_app;
