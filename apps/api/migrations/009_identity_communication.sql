CREATE OR REPLACE FUNCTION soho_claim_invitation(p_token_digest text, p_email text, p_name text, p_password_hash text)
RETURNS TABLE(user_id uuid, organisation_id uuid, workspace_id uuid, role text, branch_ids uuid[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE inv invitations%ROWTYPE; created_user uuid;
BEGIN
  SELECT * INTO inv FROM public.invitations WHERE token_digest = p_token_digest FOR UPDATE;
  IF NOT FOUND OR inv.revoked_at IS NOT NULL OR inv.expires_at <= now() OR inv.uses >= inv.max_uses THEN RAISE EXCEPTION 'INVITATION_INVALID' USING ERRCODE='P0001'; END IF;
  IF inv.email IS NOT NULL AND lower(inv.email) <> lower(p_email) THEN RAISE EXCEPTION 'INVITATION_EMAIL_MISMATCH' USING ERRCODE='P0001'; END IF;
  SELECT id INTO created_user FROM public.users WHERE email = lower(p_email);
  IF created_user IS NULL THEN INSERT INTO public.users(email,name,password_hash) VALUES (lower(p_email),p_name,p_password_hash) RETURNING id INTO created_user;
  ELSE UPDATE public.users SET name=p_name, password_hash=p_password_hash, active=true, updated_at=now() WHERE id=created_user; END IF;
  INSERT INTO public.memberships(user_id,organisation_id,workspace_id,role,branch_ids) VALUES (created_user,inv.organisation_id,inv.workspace_id,inv.role,inv.branch_ids) ON CONFLICT (user_id,organisation_id,workspace_id) DO UPDATE SET role=EXCLUDED.role, branch_ids=EXCLUDED.branch_ids, active=true;
  UPDATE public.invitations SET uses=uses+1 WHERE id=inv.id;
  RETURN QUERY SELECT created_user, inv.organisation_id, inv.workspace_id, inv.role, inv.branch_ids;
END; $$;
REVOKE ALL ON FUNCTION soho_claim_invitation(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION soho_claim_invitation(text,text,text,text) TO soho_app;
GRANT SELECT, INSERT, UPDATE ON notifications TO soho_app;
