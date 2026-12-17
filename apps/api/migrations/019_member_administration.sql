CREATE OR REPLACE FUNCTION public.soho_admin_list_members(p_organisation_id uuid,p_workspace_id uuid,p_query text DEFAULT NULL)
RETURNS TABLE(user_id uuid,email text,name text,role text,branch_ids uuid[],active boolean,last_login timestamptz,active_sessions bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT u.id,u.email,u.name,m.role,m.branch_ids,m.active,s.last_login,s.active_sessions
  FROM public.users u
  JOIN public.memberships m ON m.user_id=u.id AND m.organisation_id=p_organisation_id AND m.workspace_id=p_workspace_id
  LEFT JOIN LATERAL (
    SELECT max(a.created_at) AS last_login,
      count(*) FILTER (WHERE a.revoked_at IS NULL AND a.expires_at>now() AND a.idle_expires_at>now() AND u.active)::bigint AS active_sessions
    FROM public.auth_sessions a WHERE a.user_id=u.id
  ) s ON true
  WHERE p_organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND p_workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid
    AND EXISTS(SELECT 1 FROM public.memberships actor WHERE actor.user_id=nullif(current_setting('app.user_id',true),'')::uuid AND actor.organisation_id=p_organisation_id AND actor.workspace_id=p_workspace_id AND actor.active AND actor.role IN ('super_admin','admin'))
    AND (coalesce(trim(p_query),'')='' OR u.name ILIKE '%'||trim(p_query)||'%' OR u.email ILIKE '%'||trim(p_query)||'%')
  ORDER BY lower(u.name),u.id
$$;

CREATE OR REPLACE FUNCTION public.soho_admin_get_member(p_organisation_id uuid,p_workspace_id uuid,p_user_id uuid)
RETURNS TABLE(user_id uuid,email text,name text,user_active boolean,is_owner boolean,last_login timestamptz,memberships jsonb,sessions jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT u.id,u.email,u.name,u.active,(i.owner_user_id=u.id),s.last_login,
    coalesce((SELECT jsonb_agg(jsonb_build_object('workspaceId',m.workspace_id,'workspaceName',w.name,'role',m.role,'branchIds',m.branch_ids,'active',m.active) ORDER BY w.name)
      FROM public.memberships m JOIN public.workspaces w ON w.id=m.workspace_id AND w.organisation_id=m.organisation_id
      WHERE m.user_id=u.id AND m.organisation_id=p_organisation_id AND (m.workspace_id=p_workspace_id OR EXISTS(SELECT 1 FROM public.memberships actor WHERE actor.user_id=nullif(current_setting('app.user_id',true),'')::uuid AND actor.organisation_id=p_organisation_id AND actor.workspace_id=p_workspace_id AND actor.active AND actor.role='super_admin'))),'[]'::jsonb),
    CASE WHEN i.owner_user_id=nullif(current_setting('app.user_id',true),'')::uuid THEN s.sessions ELSE '[]'::jsonb END
  FROM public.users u
  JOIN public.memberships target ON target.user_id=u.id AND target.organisation_id=p_organisation_id AND target.workspace_id=p_workspace_id
  LEFT JOIN public.install_state i ON i.id=true
  LEFT JOIN LATERAL (
    SELECT max(a.created_at) AS last_login,
      coalesce(jsonb_agg(jsonb_build_object('deviceLabel',a.device_label,'createdAt',a.created_at,'lastSeenAt',a.last_seen_at,'expiresAt',a.expires_at,'active',(a.revoked_at IS NULL AND a.expires_at>now() AND a.idle_expires_at>now() AND u.active)) ORDER BY a.last_seen_at DESC),'[]'::jsonb) AS sessions
    FROM public.auth_sessions a WHERE a.user_id=u.id
  ) s ON true
  WHERE p_organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND p_workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid
    AND p_user_id=target.user_id
    AND EXISTS(SELECT 1 FROM public.memberships actor WHERE actor.user_id=nullif(current_setting('app.user_id',true),'')::uuid AND actor.organisation_id=p_organisation_id AND actor.workspace_id=p_workspace_id AND actor.active AND actor.role IN ('super_admin','admin'))
    AND EXISTS(SELECT 1 FROM public.memberships actor WHERE actor.user_id=nullif(current_setting('app.user_id',true),'')::uuid AND actor.organisation_id=p_organisation_id AND actor.workspace_id=p_workspace_id AND actor.active AND actor.role IN ('super_admin','admin'))
$$;

CREATE OR REPLACE FUNCTION public.soho_admin_org_structure(p_organisation_id uuid)
RETURNS TABLE(workspace_id uuid,workspace_name text,branch_id uuid,branch_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT w.id,w.name,b.id,b.name
  FROM public.workspaces w LEFT JOIN public.branches b ON b.organisation_id=w.organisation_id AND b.workspace_id=w.id AND b.active
  WHERE w.organisation_id=p_organisation_id AND w.active
    AND p_organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND EXISTS(SELECT 1 FROM public.memberships actor WHERE actor.user_id=nullif(current_setting('app.user_id',true),'')::uuid AND actor.organisation_id=p_organisation_id AND actor.workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid AND actor.active AND actor.role IN ('super_admin','admin'))
    AND (w.id=nullif(current_setting('app.workspace_id',true),'')::uuid OR EXISTS(SELECT 1 FROM public.memberships actor WHERE actor.user_id=nullif(current_setting('app.user_id',true),'')::uuid AND actor.organisation_id=p_organisation_id AND actor.workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid AND actor.active AND actor.role='super_admin'))
  ORDER BY w.name,b.name
$$;

CREATE OR REPLACE FUNCTION public.soho_admin_set_membership(p_organisation_id uuid,p_workspace_id uuid,p_actor_id uuid,p_user_id uuid,p_role text,p_branch_ids uuid[],p_active boolean,p_request_id text)
RETURNS TABLE(role text,branch_ids uuid[],active boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_role text; owner_id uuid; branch_count integer;
BEGIN
  IF p_organisation_id IS DISTINCT FROM nullif(current_setting('app.organisation_id',true),'')::uuid
    OR p_workspace_id IS DISTINCT FROM nullif(current_setting('app.workspace_id',true),'')::uuid
    OR p_actor_id IS DISTINCT FROM nullif(current_setting('app.user_id',true),'')::uuid THEN RETURN; END IF;
  SELECT m.role INTO actor_role FROM public.memberships m WHERE m.user_id=p_actor_id AND m.organisation_id=p_organisation_id AND m.workspace_id=p_workspace_id AND m.active;
  IF actor_role IS NULL OR actor_role NOT IN ('super_admin','admin') OR p_role NOT IN ('admin','manager','accountant','sales','employee','support_agent','viewer') THEN RETURN; END IF;
  SELECT owner_user_id INTO owner_id FROM public.install_state WHERE id=true;
  IF p_user_id=owner_id AND NOT p_active THEN RETURN; END IF;
  IF actor_role='admin' AND (p_role IN ('admin','super_admin') OR EXISTS(SELECT 1 FROM public.memberships m WHERE m.user_id=p_user_id AND m.organisation_id=p_organisation_id AND m.workspace_id=p_workspace_id AND m.role IN ('admin','super_admin'))) THEN RETURN; END IF;
  IF actor_role='admin' AND EXISTS(SELECT 1 FROM public.memberships actor WHERE actor.user_id=p_actor_id AND actor.organisation_id=p_organisation_id AND actor.workspace_id=p_workspace_id AND cardinality(actor.branch_ids)>0 AND (cardinality(coalesce(p_branch_ids,ARRAY[]::uuid[]))=0 OR NOT (coalesce(p_branch_ids,ARRAY[]::uuid[]) <@ actor.branch_ids))) THEN RETURN; END IF;
  SELECT count(*) INTO branch_count FROM (SELECT DISTINCT x FROM unnest(coalesce(p_branch_ids,ARRAY[]::uuid[])) AS x) requested
    JOIN public.branches b ON b.id=requested.x AND b.organisation_id=p_organisation_id AND b.workspace_id=p_workspace_id AND b.active;
  IF branch_count<>cardinality(coalesce(p_branch_ids,ARRAY[]::uuid[])) THEN RETURN; END IF;
  RETURN QUERY UPDATE public.memberships m SET role=p_role,branch_ids=coalesce(p_branch_ids,ARRAY[]::uuid[]),active=p_active
    WHERE m.user_id=p_user_id AND m.organisation_id=p_organisation_id AND m.workspace_id=p_workspace_id
    RETURNING m.role,m.branch_ids,m.active;
  IF NOT FOUND THEN RETURN; END IF;
  INSERT INTO public.audit_events(organisation_id,workspace_id,actor_user_id,action,module,entity,record_id,summary,request_id)
    VALUES(p_organisation_id,p_workspace_id,p_actor_id,'updated','identity','membership',p_user_id,
      'Updated member role, branch scope, or active status',p_request_id);
END $$;

CREATE OR REPLACE FUNCTION public.soho_admin_assign_workspace(p_organisation_id uuid,p_workspace_id uuid,p_actor_id uuid,p_user_id uuid,p_role text,p_branch_ids uuid[],p_request_id text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_role text; branch_count integer;
BEGIN
  IF p_organisation_id IS DISTINCT FROM nullif(current_setting('app.organisation_id',true),'')::uuid
    OR p_actor_id IS DISTINCT FROM nullif(current_setting('app.user_id',true),'')::uuid THEN RETURN false; END IF;
  SELECT m.role INTO actor_role FROM public.memberships m WHERE m.user_id=p_actor_id AND m.organisation_id=p_organisation_id AND m.workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid AND m.active;
  IF actor_role IS NULL OR actor_role NOT IN ('super_admin','admin') OR (actor_role='admin' AND (p_workspace_id<>nullif(current_setting('app.workspace_id',true),'')::uuid OR p_role='admin'))
    OR p_role NOT IN ('admin','manager','accountant','sales','employee','support_agent','viewer') THEN RETURN false; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_user_id AND u.active)
    OR NOT EXISTS(SELECT 1 FROM public.memberships m WHERE m.user_id=p_user_id AND m.organisation_id=p_organisation_id)
    OR NOT EXISTS(SELECT 1 FROM public.workspaces w WHERE w.id=p_workspace_id AND w.organisation_id=p_organisation_id AND w.active) THEN RETURN false; END IF;
  SELECT count(*) INTO branch_count FROM (SELECT DISTINCT x FROM unnest(coalesce(p_branch_ids,ARRAY[]::uuid[])) AS x) requested
    JOIN public.branches b ON b.id=requested.x AND b.organisation_id=p_organisation_id AND b.workspace_id=p_workspace_id AND b.active;
  IF branch_count<>cardinality(coalesce(p_branch_ids,ARRAY[]::uuid[])) THEN RETURN false; END IF;
  IF actor_role='admin' AND EXISTS(SELECT 1 FROM public.memberships actor WHERE actor.user_id=p_actor_id AND actor.organisation_id=p_organisation_id AND actor.workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid AND cardinality(actor.branch_ids)>0 AND (cardinality(coalesce(p_branch_ids,ARRAY[]::uuid[]))=0 OR NOT (coalesce(p_branch_ids,ARRAY[]::uuid[]) <@ actor.branch_ids))) THEN RETURN false; END IF;
  INSERT INTO public.memberships(user_id,organisation_id,workspace_id,role,branch_ids,active)
    VALUES(p_user_id,p_organisation_id,p_workspace_id,p_role,coalesce(p_branch_ids,ARRAY[]::uuid[]),true)
    ON CONFLICT(user_id,organisation_id,workspace_id) DO UPDATE SET role=EXCLUDED.role,branch_ids=EXCLUDED.branch_ids,active=true;
  INSERT INTO public.audit_events(organisation_id,workspace_id,actor_user_id,action,module,entity,record_id,summary,request_id)
    VALUES(p_organisation_id,nullif(current_setting('app.workspace_id',true),'')::uuid,p_actor_id,'assigned','identity','membership',p_user_id,'Assigned member to an organisation workspace',p_request_id);
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.soho_admin_remove_membership(p_organisation_id uuid,p_workspace_id uuid,p_actor_id uuid,p_user_id uuid,p_request_id text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_role text; owner_id uuid;
BEGIN
  IF p_organisation_id IS DISTINCT FROM nullif(current_setting('app.organisation_id',true),'')::uuid
    OR p_workspace_id IS DISTINCT FROM nullif(current_setting('app.workspace_id',true),'')::uuid
    OR p_actor_id IS DISTINCT FROM nullif(current_setting('app.user_id',true),'')::uuid OR p_actor_id=p_user_id THEN RETURN false; END IF;
  SELECT m.role INTO actor_role FROM public.memberships m WHERE m.user_id=p_actor_id AND m.organisation_id=p_organisation_id AND m.workspace_id=p_workspace_id AND m.active;
  SELECT owner_user_id INTO owner_id FROM public.install_state WHERE id=true;
  IF actor_role IS NULL OR actor_role NOT IN ('super_admin','admin') OR p_user_id=owner_id THEN RETURN false; END IF;
  IF actor_role='admin' AND EXISTS(SELECT 1 FROM public.memberships m WHERE m.user_id=p_user_id AND m.organisation_id=p_organisation_id AND m.workspace_id=p_workspace_id AND m.role IN ('admin','super_admin')) THEN RETURN false; END IF;
  DELETE FROM public.memberships WHERE user_id=p_user_id AND organisation_id=p_organisation_id AND workspace_id=p_workspace_id;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.audit_events(organisation_id,workspace_id,actor_user_id,action,module,entity,record_id,summary,request_id)
    VALUES(p_organisation_id,p_workspace_id,p_actor_id,'removed','identity','membership',p_user_id,'Removed member from workspace',p_request_id);
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.soho_admin_transfer_owner(p_organisation_id uuid,p_workspace_id uuid,p_actor_id uuid,p_target_id uuid,p_request_id text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE owner_id uuid;
BEGIN
  IF p_organisation_id IS DISTINCT FROM nullif(current_setting('app.organisation_id',true),'')::uuid
    OR p_workspace_id IS DISTINCT FROM nullif(current_setting('app.workspace_id',true),'')::uuid
    OR p_actor_id IS DISTINCT FROM nullif(current_setting('app.user_id',true),'')::uuid THEN RETURN false; END IF;
  SELECT owner_user_id INTO owner_id FROM public.install_state WHERE id=true FOR UPDATE;
  IF owner_id IS NULL OR owner_id<>p_actor_id OR owner_id=p_target_id
    OR NOT EXISTS(SELECT 1 FROM public.memberships m WHERE m.user_id=p_target_id AND m.organisation_id=p_organisation_id AND m.workspace_id=p_workspace_id AND m.active) THEN RETURN false; END IF;
  UPDATE public.memberships SET role='admin' WHERE user_id=owner_id AND organisation_id=p_organisation_id AND role='super_admin';
  UPDATE public.memberships SET role='super_admin' WHERE user_id=p_target_id AND organisation_id=p_organisation_id AND active;
  INSERT INTO public.memberships(user_id,organisation_id,workspace_id,role,branch_ids,active)
    SELECT p_target_id,p_organisation_id,w.id,'super_admin',ARRAY[]::uuid[],true FROM public.workspaces w
    WHERE w.organisation_id=p_organisation_id AND w.active
    ON CONFLICT(user_id,organisation_id,workspace_id) DO UPDATE SET role='super_admin',active=true;
  UPDATE public.install_state SET owner_user_id=p_target_id,updated_at=now() WHERE id=true;
  UPDATE public.auth_sessions SET revoked_at=now() WHERE user_id IN (owner_id,p_target_id) AND revoked_at IS NULL;
  INSERT INTO public.audit_events(organisation_id,workspace_id,actor_user_id,action,module,entity,record_id,summary,request_id)
    VALUES(p_organisation_id,p_workspace_id,p_actor_id,'transferred_owner','identity','organisation',p_target_id,'Transferred organisation owner access after reauthentication; affected sessions revoked',p_request_id);
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.soho_admin_list_invitations(p_organisation_id uuid,p_workspace_id uuid)
RETURNS TABLE(id uuid,email text,role text,branch_ids uuid[],expires_at timestamptz,uses integer,max_uses integer,revoked_at timestamptz,created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT i.id,i.email,i.role,i.branch_ids,i.expires_at,i.uses,i.max_uses,i.revoked_at,i.created_at
  FROM public.invitations i
  WHERE i.organisation_id=p_organisation_id AND i.workspace_id=p_workspace_id
    AND p_organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND p_workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid
    AND EXISTS(SELECT 1 FROM public.memberships actor WHERE actor.user_id=nullif(current_setting('app.user_id',true),'')::uuid AND actor.organisation_id=p_organisation_id AND actor.workspace_id=p_workspace_id AND actor.active AND actor.role IN ('super_admin','admin'))
  ORDER BY i.created_at DESC
$$;

CREATE OR REPLACE FUNCTION public.soho_admin_create_invitation(p_organisation_id uuid,p_workspace_id uuid,p_actor_id uuid,p_email text,p_token_digest text,p_role text,p_branch_ids uuid[],p_expires_at timestamptz,p_request_id text)
RETURNS TABLE(id uuid,expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_role text; branch_count integer; created_id uuid; created_expiry timestamptz;
BEGIN
  IF p_organisation_id IS DISTINCT FROM nullif(current_setting('app.organisation_id',true),'')::uuid
    OR p_workspace_id IS DISTINCT FROM nullif(current_setting('app.workspace_id',true),'')::uuid
    OR p_actor_id IS DISTINCT FROM nullif(current_setting('app.user_id',true),'')::uuid THEN RETURN; END IF;
  SELECT m.role INTO actor_role FROM public.memberships m WHERE m.user_id=p_actor_id AND m.organisation_id=p_organisation_id AND m.workspace_id=p_workspace_id AND m.active;
  IF actor_role IS NULL OR actor_role NOT IN ('super_admin','admin') OR (actor_role='admin' AND p_role='admin') OR p_role NOT IN ('admin','manager','accountant','sales','employee','support_agent','viewer') THEN RETURN; END IF;
  SELECT count(*) INTO branch_count FROM (SELECT DISTINCT x FROM unnest(coalesce(p_branch_ids,ARRAY[]::uuid[])) AS x) requested
    JOIN public.branches b ON b.id=requested.x AND b.organisation_id=p_organisation_id AND b.workspace_id=p_workspace_id AND b.active;
  IF branch_count<>cardinality(coalesce(p_branch_ids,ARRAY[]::uuid[])) THEN RETURN; END IF;
  IF actor_role='admin' AND EXISTS(SELECT 1 FROM public.memberships actor WHERE actor.user_id=p_actor_id AND actor.organisation_id=p_organisation_id AND actor.workspace_id=p_workspace_id AND cardinality(actor.branch_ids)>0 AND (cardinality(coalesce(p_branch_ids,ARRAY[]::uuid[]))=0 OR NOT (coalesce(p_branch_ids,ARRAY[]::uuid[]) <@ actor.branch_ids))) THEN RETURN; END IF;
  INSERT INTO public.invitations(organisation_id,workspace_id,inviter_user_id,email,token_digest,role,branch_ids,expires_at,max_uses)
    VALUES(p_organisation_id,p_workspace_id,p_actor_id,p_email,p_token_digest,p_role,coalesce(p_branch_ids,ARRAY[]::uuid[]),p_expires_at,1)
    RETURNING public.invitations.id,public.invitations.expires_at INTO created_id,created_expiry;
  INSERT INTO public.audit_events(organisation_id,workspace_id,actor_user_id,action,module,entity,record_id,summary,request_id)
    VALUES(p_organisation_id,p_workspace_id,p_actor_id,'invited','identity','invitation',created_id,'Created a one-use local member invitation',p_request_id);
  RETURN QUERY SELECT created_id,created_expiry;
END $$;

CREATE OR REPLACE FUNCTION public.soho_admin_revoke_invitation(p_organisation_id uuid,p_workspace_id uuid,p_actor_id uuid,p_invitation_id uuid,p_request_id text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_role text; changed_id uuid;
BEGIN
  IF p_organisation_id IS DISTINCT FROM nullif(current_setting('app.organisation_id',true),'')::uuid
    OR p_workspace_id IS DISTINCT FROM nullif(current_setting('app.workspace_id',true),'')::uuid
    OR p_actor_id IS DISTINCT FROM nullif(current_setting('app.user_id',true),'')::uuid THEN RETURN false; END IF;
  SELECT m.role INTO actor_role FROM public.memberships m WHERE m.user_id=p_actor_id AND m.organisation_id=p_organisation_id AND m.workspace_id=p_workspace_id AND m.active;
  IF actor_role IS NULL OR actor_role NOT IN ('super_admin','admin') THEN RETURN false; END IF;
  UPDATE public.invitations SET revoked_at=now() WHERE id=p_invitation_id AND organisation_id=p_organisation_id AND workspace_id=p_workspace_id AND revoked_at IS NULL AND uses<max_uses RETURNING id INTO changed_id;
  IF changed_id IS NULL THEN RETURN false; END IF;
  INSERT INTO public.audit_events(organisation_id,workspace_id,actor_user_id,action,module,entity,record_id,summary,request_id)
    VALUES(p_organisation_id,p_workspace_id,p_actor_id,'revoked','identity','invitation',changed_id,'Revoked a member invitation',p_request_id);
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.soho_admin_resend_invitation(p_organisation_id uuid,p_workspace_id uuid,p_actor_id uuid,p_invitation_id uuid,p_token_digest text,p_expires_at timestamptz,p_request_id text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_role text; changed_id uuid;
BEGIN
  IF p_organisation_id IS DISTINCT FROM nullif(current_setting('app.organisation_id',true),'')::uuid
    OR p_workspace_id IS DISTINCT FROM nullif(current_setting('app.workspace_id',true),'')::uuid
    OR p_actor_id IS DISTINCT FROM nullif(current_setting('app.user_id',true),'')::uuid THEN RETURN false; END IF;
  SELECT m.role INTO actor_role FROM public.memberships m WHERE m.user_id=p_actor_id AND m.organisation_id=p_organisation_id AND m.workspace_id=p_workspace_id AND m.active;
  IF actor_role IS NULL OR actor_role NOT IN ('super_admin','admin') THEN RETURN false; END IF;
  UPDATE public.invitations SET token_digest=p_token_digest,expires_at=p_expires_at
    WHERE id=p_invitation_id AND organisation_id=p_organisation_id AND workspace_id=p_workspace_id AND revoked_at IS NULL AND uses<max_uses AND (actor_role='super_admin' OR role<>'admin') RETURNING id INTO changed_id;
  IF changed_id IS NULL THEN RETURN false; END IF;
  INSERT INTO public.audit_events(organisation_id,workspace_id,actor_user_id,action,module,entity,record_id,summary,request_id)
    VALUES(p_organisation_id,p_workspace_id,p_actor_id,'resent','identity','invitation',changed_id,'Rotated a local invitation token and expiry',p_request_id);
  RETURN true;
END $$;

DO $$
DECLARE signature text;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'public.soho_admin_list_members(uuid,uuid,text)',
    'public.soho_admin_get_member(uuid,uuid,uuid)',
    'public.soho_admin_org_structure(uuid)',
    'public.soho_admin_set_membership(uuid,uuid,uuid,uuid,text,uuid[],boolean,text)',
    'public.soho_admin_assign_workspace(uuid,uuid,uuid,uuid,text,uuid[],text)',
    'public.soho_admin_remove_membership(uuid,uuid,uuid,uuid,text)',
    'public.soho_admin_transfer_owner(uuid,uuid,uuid,uuid,text)',
    'public.soho_admin_list_invitations(uuid,uuid)',
    'public.soho_admin_create_invitation(uuid,uuid,uuid,text,text,text,uuid[],timestamptz,text)',
    'public.soho_admin_revoke_invitation(uuid,uuid,uuid,uuid,text)',
    'public.soho_admin_resend_invitation(uuid,uuid,uuid,uuid,text,timestamptz,text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',signature);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO soho_app',signature);
  END LOOP;
END $$;
