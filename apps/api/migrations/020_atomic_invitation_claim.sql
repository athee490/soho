REVOKE ALL ON FUNCTION public.soho_claim_invitation(text,text,text,text) FROM PUBLIC, soho_app;

CREATE OR REPLACE FUNCTION public.soho_claim_invitation_atomic(
  p_token_digest text,
  p_email text,
  p_name text,
  p_password_hash text,
  p_deployment_organisation_id uuid,
  p_link_user_id uuid,
  p_request_id text
)
RETURNS TABLE(user_id uuid, organisation_id uuid, workspace_id uuid, role text, branch_ids uuid[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  inv public.invitations%ROWTYPE;
  resolved_user_id uuid;
  inviter_role text;
  valid_branch_count integer;
BEGIN
  IF p_token_digest !~ '^[a-f0-9]{64}$' OR p_email IS NULL OR p_email <> lower(trim(p_email)) OR p_deployment_organisation_id IS NULL THEN
    RAISE EXCEPTION 'INVITATION_INVALID' USING ERRCODE='P0001';
  END IF;

  SELECT * INTO inv
    FROM public.invitations
    WHERE token_digest=p_token_digest AND organisation_id=p_deployment_organisation_id
    FOR UPDATE;
  IF NOT FOUND OR inv.revoked_at IS NOT NULL OR inv.expires_at<=now() OR inv.uses>=inv.max_uses THEN
    RAISE EXCEPTION 'INVITATION_INVALID' USING ERRCODE='P0001';
  END IF;
  IF inv.email IS NOT NULL AND lower(inv.email)<>p_email THEN
    RAISE EXCEPTION 'INVITATION_INVALID' USING ERRCODE='P0001';
  END IF;
  IF inv.role NOT IN ('admin','manager','accountant','sales','employee','support_agent','viewer') THEN
    RAISE EXCEPTION 'INVITATION_INVALID' USING ERRCODE='P0001';
  END IF;

  SELECT m.role INTO inviter_role
    FROM public.memberships m
    WHERE m.user_id=inv.inviter_user_id AND m.organisation_id=inv.organisation_id
      AND m.workspace_id=inv.workspace_id AND m.active;
  IF inviter_role IS NULL OR inviter_role NOT IN ('super_admin','admin') OR (inviter_role='admin' AND inv.role='admin') THEN
    RAISE EXCEPTION 'INVITATION_INVALID' USING ERRCODE='P0001';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.workspaces w
    WHERE w.id=inv.workspace_id AND w.organisation_id=inv.organisation_id AND w.active
  ) THEN
    RAISE EXCEPTION 'INVITATION_INVALID' USING ERRCODE='P0001';
  END IF;
  SELECT count(*) INTO valid_branch_count
    FROM unnest(inv.branch_ids) AS requested(branch_id)
    JOIN public.branches b ON b.id=requested.branch_id AND b.organisation_id=inv.organisation_id
      AND b.workspace_id=inv.workspace_id AND b.active;
  IF valid_branch_count<>cardinality(inv.branch_ids) THEN
    RAISE EXCEPTION 'INVITATION_INVALID' USING ERRCODE='P0001';
  END IF;

  SELECT u.id INTO resolved_user_id
    FROM public.users u WHERE u.email=p_email FOR UPDATE;
  IF resolved_user_id IS NULL THEN
    IF p_link_user_id IS NOT NULL OR p_password_hash IS NULL OR p_name IS NULL OR trim(p_name)='' THEN
      RAISE EXCEPTION 'INVITATION_INVALID' USING ERRCODE='P0001';
    END IF;
    INSERT INTO public.users(email,name,password_hash)
      VALUES(p_email,trim(p_name),p_password_hash)
      RETURNING id INTO resolved_user_id;
  ELSE
    IF p_link_user_id IS DISTINCT FROM resolved_user_id OR NOT EXISTS (
      SELECT 1 FROM public.users u WHERE u.id=resolved_user_id AND u.active
    ) THEN
      RAISE EXCEPTION 'INVITATION_EXISTING_ACCOUNT_LOGIN_REQUIRED' USING ERRCODE='P0001';
    END IF;
  END IF;

  INSERT INTO public.memberships(user_id,organisation_id,workspace_id,role,branch_ids)
    VALUES(resolved_user_id,inv.organisation_id,inv.workspace_id,inv.role,inv.branch_ids)
    ON CONFLICT (user_id,organisation_id,workspace_id) DO NOTHING;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVITATION_ALREADY_MEMBER' USING ERRCODE='P0001';
  END IF;

  UPDATE public.invitations SET uses=uses+1
    WHERE id=inv.id AND uses<max_uses;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVITATION_INVALID' USING ERRCODE='P0001';
  END IF;

  INSERT INTO public.audit_events(organisation_id,workspace_id,actor_user_id,action,module,entity,record_id,summary,request_id)
    VALUES(inv.organisation_id,inv.workspace_id,resolved_user_id,'claimed','identity','invitation',inv.id,
      'Claimed an administrator-approved local invitation',p_request_id);

  RETURN QUERY SELECT resolved_user_id,inv.organisation_id,inv.workspace_id,inv.role,inv.branch_ids;
END;
$$;

REVOKE ALL ON FUNCTION public.soho_claim_invitation_atomic(text,text,text,text,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.soho_claim_invitation_atomic(text,text,text,text,uuid,uuid,text) TO soho_app;
