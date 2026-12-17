CREATE OR REPLACE FUNCTION public.soho_searchable_json(p_data jsonb, p_permissions text[])
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog, public
AS $$
DECLARE
  result jsonb;
  item record;
  required_permission text;
BEGIN
  IF p_data IS NULL THEN RETURN NULL; END IF;
  CASE jsonb_typeof(p_data)
    WHEN 'object' THEN
      result := '{}'::jsonb;
      FOR item IN SELECT key, value FROM jsonb_each(p_data) LOOP
        required_permission := public.soho_sensitive_field_permission(item.key);
        IF required_permission IS NULL
          OR required_permission = ANY(coalesce(p_permissions, ARRAY[]::text[]))
          OR '*' = ANY(coalesce(p_permissions, ARRAY[]::text[])) THEN
          result := result || jsonb_build_object(item.key, public.soho_searchable_json(item.value, p_permissions));
        END IF;
      END LOOP;
      RETURN result;
    WHEN 'array' THEN
      SELECT coalesce(jsonb_agg(public.soho_searchable_json(value, p_permissions) ORDER BY ordinal), '[]'::jsonb)
      INTO result
      FROM jsonb_array_elements(p_data) WITH ORDINALITY AS items(value, ordinal);
      RETURN result;
    ELSE
      RETURN p_data;
  END CASE;
END;
$$;

REVOKE ALL ON FUNCTION public.soho_searchable_json(jsonb,text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.soho_searchable_json(jsonb,text[]) TO soho_app;
