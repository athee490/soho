CREATE OR REPLACE FUNCTION soho_list_membership_context(p_user_id uuid)
RETURNS TABLE(
  organisation_id uuid,
  organisation_name text,
  organisation_slug text,
  workspace_id uuid,
  workspace_name text,
  workspace_slug text,
  role text,
  branch_ids uuid[],
  branches jsonb
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT m.organisation_id, o.name, o.slug, m.workspace_id, w.name, w.slug, m.role, m.branch_ids,
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name)
      FROM public.branches b
      WHERE b.organisation_id=m.organisation_id
        AND b.workspace_id=m.workspace_id
        AND b.active
        AND (COALESCE(cardinality(m.branch_ids), 0)=0 OR b.id=ANY(m.branch_ids))
    ), '[]'::jsonb)
  FROM public.memberships m
  JOIN public.organisations o ON o.id=m.organisation_id
  JOIN public.workspaces w ON w.id=m.workspace_id AND w.organisation_id=m.organisation_id
  WHERE m.user_id=p_user_id AND m.active AND o.active AND w.active
  ORDER BY o.name,w.name
$$;

REVOKE ALL ON FUNCTION soho_list_membership_context(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION soho_list_membership_context(uuid) TO soho_app;
