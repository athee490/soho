-- Empty branch lists no longer mean unrestricted branch access. Preserve existing
-- broad owner/admin access by materialising their currently active branches.
UPDATE public.memberships AS membership
SET branch_ids = COALESCE((
  SELECT array_agg(branch.id ORDER BY branch.id)
  FROM public.branches AS branch
  WHERE branch.organisation_id=membership.organisation_id
    AND branch.workspace_id=membership.workspace_id
    AND branch.active
), ARRAY[]::uuid[])
WHERE membership.role IN ('super_admin','admin')
  AND cardinality(membership.branch_ids)=0;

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
    SELECT membership.role
    FROM public.memberships AS membership
    JOIN public.organisations AS organisation
      ON organisation.id = membership.organisation_id AND organisation.active
    JOIN public.workspaces AS workspace
      ON workspace.id = membership.workspace_id AND workspace.organisation_id = membership.organisation_id AND workspace.active
    WHERE membership.user_id = p_user_id
      AND membership.organisation_id = p_organisation_id
      AND membership.workspace_id = p_workspace_id
      AND membership.active
      AND (p_branch_id IS NULL OR p_branch_id = ANY(membership.branch_ids))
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

CREATE TABLE public.access_scope_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 100),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  active boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, id),
  UNIQUE (organisation_id, name)
);

CREATE TABLE public.access_scope_assignment_workspaces (
  assignment_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  branch_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  PRIMARY KEY (assignment_id, workspace_id),
  FOREIGN KEY (organisation_id, assignment_id) REFERENCES public.access_scope_assignments(organisation_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, workspace_id) REFERENCES public.workspaces(organisation_id, id) ON DELETE CASCADE,
  CHECK (cardinality(branch_ids) <= 50)
);

ALTER TABLE public.access_scope_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.access_scope_assignment_workspaces ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.access_scope_assignments, public.access_scope_assignment_workspaces FROM PUBLIC, soho_app;

CREATE OR REPLACE FUNCTION public.soho_admin_list_scope_assignments(p_organisation_id uuid,p_workspace_id uuid)
RETURNS TABLE(id uuid,name text,description text,assignments jsonb,active boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_role text;
BEGIN
  IF p_organisation_id IS DISTINCT FROM nullif(current_setting('app.organisation_id',true),'')::uuid
    OR p_workspace_id IS DISTINCT FROM nullif(current_setting('app.workspace_id',true),'')::uuid THEN RETURN; END IF;
  SELECT membership.role INTO actor_role FROM public.memberships AS membership
  WHERE membership.user_id=nullif(current_setting('app.user_id',true),'')::uuid
    AND membership.organisation_id=p_organisation_id AND membership.workspace_id=p_workspace_id AND membership.active;
  IF actor_role IS NULL OR actor_role NOT IN ('super_admin','admin') THEN RETURN; END IF;
  RETURN QUERY
  SELECT assignment.id,assignment.name,assignment.description,
    coalesce(jsonb_agg(jsonb_build_object('workspaceId',item.workspace_id,'workspaceName',workspace.name,'branchIds',to_jsonb(item.branch_ids)) ORDER BY workspace.name) FILTER (WHERE item.workspace_id IS NOT NULL),'[]'::jsonb),
    assignment.active
  FROM public.access_scope_assignments AS assignment
  LEFT JOIN public.access_scope_assignment_workspaces AS item ON item.assignment_id=assignment.id AND item.organisation_id=assignment.organisation_id
  LEFT JOIN public.workspaces AS workspace ON workspace.id=item.workspace_id AND workspace.organisation_id=item.organisation_id
  WHERE assignment.organisation_id=p_organisation_id
    AND (actor_role='super_admin' OR NOT EXISTS (
      SELECT 1 FROM public.access_scope_assignment_workspaces AS hidden
      WHERE hidden.assignment_id=assignment.id AND hidden.organisation_id=p_organisation_id AND hidden.workspace_id<>p_workspace_id
    ))
  GROUP BY assignment.id,assignment.name,assignment.description,assignment.active
  ORDER BY assignment.name;
END $$;

CREATE OR REPLACE FUNCTION public.soho_admin_create_scope_assignment(p_organisation_id uuid,p_actor_id uuid,p_name text,p_description text,p_assignments jsonb,p_request_id text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_role text; actor_branches uuid[]; current_workspace uuid; item jsonb; target_workspace uuid; target_branches uuid[]; valid_count integer; assignment_id uuid;
BEGIN
  current_workspace := nullif(current_setting('app.workspace_id',true),'')::uuid;
  IF p_organisation_id IS DISTINCT FROM nullif(current_setting('app.organisation_id',true),'')::uuid
    OR p_actor_id IS DISTINCT FROM nullif(current_setting('app.user_id',true),'')::uuid
    OR length(btrim(coalesce(p_name,''))) NOT BETWEEN 2 AND 100
    OR length(coalesce(p_description,''))>500
    OR p_assignments IS NULL OR jsonb_typeof(p_assignments) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
  IF jsonb_array_length(p_assignments)<1 OR jsonb_array_length(p_assignments)>50
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_assignments) AS values(value) WHERE jsonb_typeof(value) IS DISTINCT FROM 'object' OR jsonb_typeof(value->'branchIds') NOT IN ('array','null'))
    OR (SELECT count(*) FROM jsonb_array_elements(p_assignments))<>(SELECT count(DISTINCT value->>'workspaceId') FROM jsonb_array_elements(p_assignments)) THEN RETURN NULL; END IF;
  SELECT membership.role,membership.branch_ids INTO actor_role,actor_branches FROM public.memberships AS membership
  WHERE membership.user_id=p_actor_id AND membership.organisation_id=p_organisation_id AND membership.workspace_id=current_workspace AND membership.active;
  IF actor_role IS NULL OR actor_role NOT IN ('super_admin','admin') THEN RETURN NULL; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_assignments) AS values(value) LOOP
    target_workspace := (item->>'workspaceId')::uuid;
    SELECT coalesce(array_agg(value::uuid ORDER BY value::uuid),ARRAY[]::uuid[]) INTO target_branches
    FROM jsonb_array_elements_text(coalesce(item->'branchIds','[]'::jsonb)) AS values(value);
    IF cardinality(target_branches)>50
      OR cardinality(target_branches)<>(SELECT count(DISTINCT branch_id) FROM unnest(target_branches) AS requested(branch_id))
      OR NOT EXISTS(SELECT 1 FROM public.workspaces AS workspace WHERE workspace.id=target_workspace AND workspace.organisation_id=p_organisation_id AND workspace.active)
      OR (actor_role='admin' AND (target_workspace<>current_workspace OR NOT (target_branches <@ actor_branches))) THEN RETURN NULL; END IF;
    SELECT count(*) INTO valid_count FROM unnest(target_branches) AS requested(branch_id)
      JOIN public.branches AS branch ON branch.id=requested.branch_id AND branch.organisation_id=p_organisation_id AND branch.workspace_id=target_workspace AND branch.active;
    IF valid_count<>cardinality(target_branches) THEN RETURN NULL; END IF;
  END LOOP;
  INSERT INTO public.access_scope_assignments(organisation_id,name,description,created_by)
  VALUES(p_organisation_id,btrim(p_name),btrim(coalesce(p_description,'')),p_actor_id) RETURNING id INTO assignment_id;
  FOR item IN SELECT value FROM jsonb_array_elements(p_assignments) AS values(value) LOOP
    target_workspace := (item->>'workspaceId')::uuid;
    SELECT coalesce(array_agg(value::uuid ORDER BY value::uuid),ARRAY[]::uuid[]) INTO target_branches
    FROM jsonb_array_elements_text(coalesce(item->'branchIds','[]'::jsonb)) AS values(value);
    INSERT INTO public.access_scope_assignment_workspaces(assignment_id,organisation_id,workspace_id,branch_ids)
    VALUES(assignment_id,p_organisation_id,target_workspace,target_branches);
  END LOOP;
  INSERT INTO public.audit_events(organisation_id,workspace_id,actor_user_id,action,module,entity,record_id,summary,request_id)
  VALUES(p_organisation_id,current_workspace,p_actor_id,'created','identity','access_scope_assignment',assignment_id,'Created reusable multi-workspace scope assignment',p_request_id);
  RETURN assignment_id;
END $$;

CREATE OR REPLACE FUNCTION public.soho_admin_delete_scope_assignment(p_organisation_id uuid,p_actor_id uuid,p_assignment_id uuid,p_request_id text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_role text; current_workspace uuid; deleted_name text;
BEGIN
  current_workspace := nullif(current_setting('app.workspace_id',true),'')::uuid;
  IF p_organisation_id IS DISTINCT FROM nullif(current_setting('app.organisation_id',true),'')::uuid
    OR p_actor_id IS DISTINCT FROM nullif(current_setting('app.user_id',true),'')::uuid THEN RETURN false; END IF;
  SELECT membership.role INTO actor_role FROM public.memberships AS membership WHERE membership.user_id=p_actor_id AND membership.organisation_id=p_organisation_id AND membership.workspace_id=current_workspace AND membership.active;
  IF actor_role IS NULL OR actor_role NOT IN ('super_admin','admin') THEN RETURN false; END IF;
  SELECT assignment.name INTO deleted_name FROM public.access_scope_assignments AS assignment
  WHERE assignment.id=p_assignment_id AND assignment.organisation_id=p_organisation_id AND assignment.active
    AND (actor_role='super_admin' OR NOT EXISTS(SELECT 1 FROM public.access_scope_assignment_workspaces AS item WHERE item.assignment_id=assignment.id AND item.workspace_id<>current_workspace));
  IF deleted_name IS NULL THEN RETURN false; END IF;
  UPDATE public.access_scope_assignments SET active=false,updated_at=now() WHERE id=p_assignment_id AND organisation_id=p_organisation_id;
  INSERT INTO public.audit_events(organisation_id,workspace_id,actor_user_id,action,module,entity,record_id,summary,request_id)
  VALUES(p_organisation_id,current_workspace,p_actor_id,'deactivated','identity','access_scope_assignment',p_assignment_id,'Deactivated reusable scope assignment '||deleted_name,p_request_id);
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.soho_admin_apply_scope_assignment(p_organisation_id uuid,p_actor_id uuid,p_user_id uuid,p_assignment_id uuid,p_role text,p_request_id text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_role text; actor_branches uuid[]; current_workspace uuid; owner_id uuid; scope_item record; valid_count integer;
BEGIN
  current_workspace := nullif(current_setting('app.workspace_id',true),'')::uuid;
  IF p_organisation_id IS DISTINCT FROM nullif(current_setting('app.organisation_id',true),'')::uuid
    OR p_actor_id IS DISTINCT FROM nullif(current_setting('app.user_id',true),'')::uuid
    OR p_role IS NULL OR p_role NOT IN ('admin','manager','accountant','sales','employee','support_agent','viewer') THEN RETURN false; END IF;
  SELECT membership.role,membership.branch_ids INTO actor_role,actor_branches FROM public.memberships AS membership
  WHERE membership.user_id=p_actor_id AND membership.organisation_id=p_organisation_id AND membership.workspace_id=current_workspace AND membership.active;
  SELECT owner_user_id INTO owner_id FROM public.install_state WHERE id=true;
  IF actor_role IS NULL OR actor_role NOT IN ('super_admin','admin') OR (actor_role='admin' AND p_role='admin') OR p_user_id=owner_id OR p_user_id=p_actor_id
    OR NOT EXISTS(SELECT 1 FROM public.users AS target WHERE target.id=p_user_id AND target.active)
    OR NOT EXISTS(SELECT 1 FROM public.memberships AS target_membership WHERE target_membership.user_id=p_user_id AND target_membership.organisation_id=p_organisation_id)
    OR NOT EXISTS(SELECT 1 FROM public.access_scope_assignments AS assignment WHERE assignment.id=p_assignment_id AND assignment.organisation_id=p_organisation_id AND assignment.active)
    OR NOT EXISTS(SELECT 1 FROM public.access_scope_assignment_workspaces AS item WHERE item.assignment_id=p_assignment_id AND item.organisation_id=p_organisation_id) THEN RETURN false; END IF;
  IF actor_role='admin' AND EXISTS(SELECT 1 FROM public.access_scope_assignment_workspaces AS item WHERE item.assignment_id=p_assignment_id AND item.organisation_id=p_organisation_id AND (item.workspace_id<>current_workspace OR NOT (item.branch_ids <@ actor_branches))) THEN RETURN false; END IF;
  IF EXISTS(
    SELECT 1 FROM public.access_scope_assignment_workspaces AS item
    WHERE item.assignment_id=p_assignment_id AND item.organisation_id=p_organisation_id
      AND (NOT EXISTS(SELECT 1 FROM public.workspaces AS workspace WHERE workspace.id=item.workspace_id AND workspace.organisation_id=p_organisation_id AND workspace.active)
        OR (SELECT count(*) FROM unnest(item.branch_ids) AS requested(branch_id) JOIN public.branches AS branch ON branch.id=requested.branch_id AND branch.organisation_id=p_organisation_id AND branch.workspace_id=item.workspace_id AND branch.active)<>cardinality(item.branch_ids))
  ) THEN RETURN false; END IF;
  -- Applying a preset updates only its listed workspaces; other memberships remain unchanged.
  FOR scope_item IN SELECT workspace_id,branch_ids FROM public.access_scope_assignment_workspaces WHERE assignment_id=p_assignment_id AND organisation_id=p_organisation_id LOOP
    INSERT INTO public.memberships(user_id,organisation_id,workspace_id,role,branch_ids,active)
    VALUES(p_user_id,p_organisation_id,scope_item.workspace_id,p_role,scope_item.branch_ids,true)
    ON CONFLICT(user_id,organisation_id,workspace_id) DO UPDATE SET role=EXCLUDED.role,branch_ids=EXCLUDED.branch_ids,active=true;
    INSERT INTO public.audit_events(organisation_id,workspace_id,actor_user_id,action,module,entity,record_id,summary,request_id)
    VALUES(p_organisation_id,scope_item.workspace_id,p_actor_id,'assigned','identity','membership',p_user_id,'Applied reusable scope assignment '||p_assignment_id,p_request_id);
  END LOOP;
  UPDATE public.access_scope_assignments SET updated_at=now() WHERE id=p_assignment_id AND organisation_id=p_organisation_id;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.soho_admin_preview_role(p_organisation_id uuid,p_actor_id uuid,p_workspace_id uuid,p_branch_id uuid,p_role_key text)
RETURNS text[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_role text; actor_branches uuid[]; preview_permissions text[];
BEGIN
  IF p_organisation_id IS DISTINCT FROM nullif(current_setting('app.organisation_id',true),'')::uuid
    OR p_actor_id IS DISTINCT FROM nullif(current_setting('app.user_id',true),'')::uuid THEN RETURN ARRAY[]::text[]; END IF;
  SELECT membership.role,membership.branch_ids INTO actor_role,actor_branches FROM public.memberships AS membership
  WHERE membership.user_id=p_actor_id AND membership.organisation_id=p_organisation_id
    AND membership.workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid AND membership.active;
  IF actor_role IS NULL OR actor_role NOT IN ('super_admin','admin')
    OR NOT EXISTS(SELECT 1 FROM public.workspaces AS workspace WHERE workspace.id=p_workspace_id AND workspace.organisation_id=p_organisation_id AND workspace.active)
    OR (actor_role='admin' AND p_workspace_id<>nullif(current_setting('app.workspace_id',true),'')::uuid)
    OR (p_branch_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.branches AS branch WHERE branch.id=p_branch_id AND branch.organisation_id=p_organisation_id AND branch.workspace_id=p_workspace_id AND branch.active))
    OR (actor_role='admin' AND p_branch_id IS NOT NULL AND NOT (p_branch_id=ANY(actor_branches))) THEN RETURN ARRAY[]::text[]; END IF;
  SELECT coalesce(array_agg(role_permission.permission_key ORDER BY role_permission.permission_key),ARRAY[]::text[])
  INTO preview_permissions
  FROM public.roles AS role_row JOIN public.role_permissions AS role_permission ON role_permission.role_id=role_row.id
  WHERE role_row.role_key=p_role_key AND role_row.active
    AND (role_row.organisation_id IS NULL OR role_row.organisation_id=p_organisation_id);
  RETURN coalesce(preview_permissions,ARRAY[]::text[]);
END $$;

-- Keep the existing security-definer member and invitation entry points aligned
-- with exact branch allowlists. Empty arrays now mean no branch assignments.
CREATE OR REPLACE FUNCTION public.soho_admin_set_membership(p_organisation_id uuid,p_workspace_id uuid,p_actor_id uuid,p_user_id uuid,p_role text,p_branch_ids uuid[],p_active boolean,p_request_id text)
RETURNS TABLE(role text,branch_ids uuid[],active boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_role text; owner_id uuid; branch_count integer;
BEGIN
  IF p_organisation_id IS DISTINCT FROM nullif(current_setting('app.organisation_id',true),'')::uuid
    OR p_workspace_id IS DISTINCT FROM nullif(current_setting('app.workspace_id',true),'')::uuid
    OR p_actor_id IS DISTINCT FROM nullif(current_setting('app.user_id',true),'')::uuid THEN RETURN; END IF;
  SELECT membership.role INTO actor_role FROM public.memberships AS membership WHERE membership.user_id=p_actor_id AND membership.organisation_id=p_organisation_id AND membership.workspace_id=p_workspace_id AND membership.active;
  IF actor_role IS NULL OR actor_role NOT IN ('super_admin','admin') OR p_role IS NULL OR p_role NOT IN ('admin','manager','accountant','sales','employee','support_agent','viewer') THEN RETURN; END IF;
  SELECT owner_user_id INTO owner_id FROM public.install_state WHERE id=true;
  IF p_user_id=owner_id AND NOT p_active THEN RETURN; END IF;
  IF actor_role='admin' AND (p_role IN ('admin','super_admin') OR EXISTS(SELECT 1 FROM public.memberships AS target WHERE target.user_id=p_user_id AND target.organisation_id=p_organisation_id AND target.workspace_id=p_workspace_id AND target.role IN ('admin','super_admin'))) THEN RETURN; END IF;
  IF actor_role='admin' AND EXISTS(SELECT 1 FROM public.memberships AS actor WHERE actor.user_id=p_actor_id AND actor.organisation_id=p_organisation_id AND actor.workspace_id=p_workspace_id AND NOT (coalesce(p_branch_ids,ARRAY[]::uuid[]) <@ actor.branch_ids)) THEN RETURN; END IF;
  SELECT count(*) INTO branch_count FROM (SELECT DISTINCT requested.branch_id FROM unnest(coalesce(p_branch_ids,ARRAY[]::uuid[])) AS requested(branch_id)) AS requested
    JOIN public.branches AS branch ON branch.id=requested.branch_id AND branch.organisation_id=p_organisation_id AND branch.workspace_id=p_workspace_id AND branch.active;
  IF branch_count<>cardinality(coalesce(p_branch_ids,ARRAY[]::uuid[])) THEN RETURN; END IF;
  RETURN QUERY UPDATE public.memberships AS membership SET role=p_role,branch_ids=coalesce(p_branch_ids,ARRAY[]::uuid[]),active=p_active
    WHERE membership.user_id=p_user_id AND membership.organisation_id=p_organisation_id AND membership.workspace_id=p_workspace_id
    RETURNING membership.role,membership.branch_ids,membership.active;
  IF NOT FOUND THEN RETURN; END IF;
  INSERT INTO public.audit_events(organisation_id,workspace_id,actor_user_id,action,module,entity,record_id,summary,request_id)
    VALUES(p_organisation_id,p_workspace_id,p_actor_id,'updated','identity','membership',p_user_id,'Updated member role, branch scope, or active status',p_request_id);
END $$;

CREATE OR REPLACE FUNCTION public.soho_admin_assign_workspace(p_organisation_id uuid,p_workspace_id uuid,p_actor_id uuid,p_user_id uuid,p_role text,p_branch_ids uuid[],p_request_id text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_role text; branch_count integer; current_workspace uuid;
BEGIN
  current_workspace := nullif(current_setting('app.workspace_id',true),'')::uuid;
  IF p_organisation_id IS DISTINCT FROM nullif(current_setting('app.organisation_id',true),'')::uuid OR p_actor_id IS DISTINCT FROM nullif(current_setting('app.user_id',true),'')::uuid THEN RETURN false; END IF;
  SELECT membership.role INTO actor_role FROM public.memberships AS membership WHERE membership.user_id=p_actor_id AND membership.organisation_id=p_organisation_id AND membership.workspace_id=current_workspace AND membership.active;
  IF actor_role IS NULL OR actor_role NOT IN ('super_admin','admin') OR p_role IS NULL OR (actor_role='admin' AND (p_workspace_id<>current_workspace OR p_role='admin'))
    OR p_role NOT IN ('admin','manager','accountant','sales','employee','support_agent','viewer') THEN RETURN false; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.users AS target WHERE target.id=p_user_id AND target.active)
    OR NOT EXISTS(SELECT 1 FROM public.memberships AS target_membership WHERE target_membership.user_id=p_user_id AND target_membership.organisation_id=p_organisation_id)
    OR NOT EXISTS(SELECT 1 FROM public.workspaces AS workspace WHERE workspace.id=p_workspace_id AND workspace.organisation_id=p_organisation_id AND workspace.active) THEN RETURN false; END IF;
  IF actor_role='admin' AND EXISTS(SELECT 1 FROM public.memberships AS actor WHERE actor.user_id=p_actor_id AND actor.organisation_id=p_organisation_id AND actor.workspace_id=current_workspace AND NOT (coalesce(p_branch_ids,ARRAY[]::uuid[]) <@ actor.branch_ids)) THEN RETURN false; END IF;
  SELECT count(*) INTO branch_count FROM (SELECT DISTINCT requested.branch_id FROM unnest(coalesce(p_branch_ids,ARRAY[]::uuid[])) AS requested(branch_id)) AS requested
    JOIN public.branches AS branch ON branch.id=requested.branch_id AND branch.organisation_id=p_organisation_id AND branch.workspace_id=p_workspace_id AND branch.active;
  IF branch_count<>cardinality(coalesce(p_branch_ids,ARRAY[]::uuid[])) THEN RETURN false; END IF;
  INSERT INTO public.memberships(user_id,organisation_id,workspace_id,role,branch_ids,active)
    VALUES(p_user_id,p_organisation_id,p_workspace_id,p_role,coalesce(p_branch_ids,ARRAY[]::uuid[]),true)
    ON CONFLICT(user_id,organisation_id,workspace_id) DO UPDATE SET role=EXCLUDED.role,branch_ids=EXCLUDED.branch_ids,active=true;
  INSERT INTO public.audit_events(organisation_id,workspace_id,actor_user_id,action,module,entity,record_id,summary,request_id)
    VALUES(p_organisation_id,current_workspace,p_actor_id,'assigned','identity','membership',p_user_id,'Assigned member to an organisation workspace',p_request_id);
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.soho_admin_create_invitation(p_organisation_id uuid,p_workspace_id uuid,p_actor_id uuid,p_email text,p_token_digest text,p_role text,p_branch_ids uuid[],p_expires_at timestamptz,p_request_id text)
RETURNS TABLE(id uuid,expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_role text; actor_branches uuid[]; branch_count integer; created_id uuid; created_expiry timestamptz;
BEGIN
  IF p_organisation_id IS DISTINCT FROM nullif(current_setting('app.organisation_id',true),'')::uuid
    OR p_workspace_id IS DISTINCT FROM nullif(current_setting('app.workspace_id',true),'')::uuid
    OR p_actor_id IS DISTINCT FROM nullif(current_setting('app.user_id',true),'')::uuid THEN RETURN; END IF;
  SELECT membership.role,membership.branch_ids INTO actor_role,actor_branches FROM public.memberships AS membership WHERE membership.user_id=p_actor_id AND membership.organisation_id=p_organisation_id AND membership.workspace_id=p_workspace_id AND membership.active;
  IF actor_role IS NULL OR actor_role NOT IN ('super_admin','admin') OR p_role IS NULL OR (actor_role='admin' AND p_role='admin') OR p_role NOT IN ('admin','manager','accountant','sales','employee','support_agent','viewer') THEN RETURN; END IF;
  SELECT count(*) INTO branch_count FROM (SELECT DISTINCT requested.branch_id FROM unnest(coalesce(p_branch_ids,ARRAY[]::uuid[])) AS requested(branch_id)) AS requested
    JOIN public.branches AS branch ON branch.id=requested.branch_id AND branch.organisation_id=p_organisation_id AND branch.workspace_id=p_workspace_id AND branch.active;
  IF branch_count<>cardinality(coalesce(p_branch_ids,ARRAY[]::uuid[])) THEN RETURN; END IF;
  IF actor_role='admin' AND NOT (coalesce(p_branch_ids,ARRAY[]::uuid[]) <@ actor_branches) THEN RETURN; END IF;
  INSERT INTO public.invitations(organisation_id,workspace_id,inviter_user_id,email,token_digest,role,branch_ids,expires_at,max_uses)
    VALUES(p_organisation_id,p_workspace_id,p_actor_id,p_email,p_token_digest,p_role,coalesce(p_branch_ids,ARRAY[]::uuid[]),p_expires_at,1)
    RETURNING public.invitations.id,public.invitations.expires_at INTO created_id,created_expiry;
  INSERT INTO public.audit_events(organisation_id,workspace_id,actor_user_id,action,module,entity,record_id,summary,request_id)
    VALUES(p_organisation_id,p_workspace_id,p_actor_id,'invited','identity','invitation',created_id,'Created a one-use local member invitation',p_request_id);
  RETURN QUERY SELECT created_id,created_expiry;
END $$;

REVOKE ALL ON FUNCTION public.soho_admin_list_scope_assignments(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_admin_create_scope_assignment(uuid,uuid,text,text,jsonb,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_admin_delete_scope_assignment(uuid,uuid,uuid,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_admin_apply_scope_assignment(uuid,uuid,uuid,uuid,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_admin_preview_role(uuid,uuid,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.soho_admin_list_scope_assignments(uuid,uuid) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_admin_create_scope_assignment(uuid,uuid,text,text,jsonb,text) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_admin_delete_scope_assignment(uuid,uuid,uuid,text) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_admin_apply_scope_assignment(uuid,uuid,uuid,uuid,text,text) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_admin_preview_role(uuid,uuid,uuid,uuid,text) TO soho_app;
