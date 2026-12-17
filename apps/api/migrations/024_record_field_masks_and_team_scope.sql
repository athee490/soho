INSERT INTO permissions(permission_key,resource_key,action_key,description) VALUES
  ('people:team-read','people','team-read','Read HR records assigned to the user’s managed team'),
  ('people:personal-id-read','people','personal-id-read','Read personal identifiers and protected HR identity fields'),
  ('books:bank-read','books','bank-read','Read bank and payment-account details'),
  ('books:team-read','books','team-read','Read finance records assigned to the user’s managed team'),
  ('crm:team-read','crm','team-read','Read CRM records assigned to the user’s managed team'),
  ('crm:secret-read','crm','secret-read','Read customer and CRM credential fields')
ON CONFLICT (permission_key) DO NOTHING;

INSERT INTO role_permissions(role_id,permission_key)
SELECT role_row.id, permission_row.permission_key
FROM roles AS role_row
CROSS JOIN permissions AS permission_row
WHERE role_row.is_system AND role_row.role_key IN ('super_admin','admin')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions(role_id,permission_key)
SELECT role_row.id, assignment.permission_key
FROM (VALUES
  ('manager','people:team-read'),
  ('manager','people:export'),
  ('manager','books:team-read'),
  ('manager','crm:team-read'),
  ('manager','crm:export'),
  ('employee','people:export'),
  ('accountant','books:bank-read')
) AS assignment(role_key,permission_key)
JOIN roles AS role_row ON role_row.role_key=assignment.role_key AND role_row.is_system
JOIN permissions AS permission_row ON permission_row.permission_key=assignment.permission_key
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.soho_sensitive_field_permission(p_field text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog, public
AS $$
  SELECT CASE
    WHEN normalized ~ '(salary|compensation|grossband|grosspay|netpay|payroll|payrate|bonus|deduction)' THEN 'people:payroll-read'
    WHEN normalized ~ '(bankaccount|accountnumber|accountno|ifsc|iban|swift|routingnumber|cardnumber|cardverification|cvv)' THEN 'books:bank-read'
    WHEN normalized ~ '(nationalid|taxid|aadhaar|ssn|passport|personalid|dateofbirth|birthdate)' OR normalized = 'pan' OR normalized ~ '(pan(id|number|identifier|value)?$|taxpan)' THEN 'people:personal-id-read'
    WHEN normalized ~ '(secret|password|token|credential|apikey|accesskey|privatekey)' THEN 'crm:secret-read'
    ELSE NULL
  END
  FROM (SELECT regexp_replace(lower(coalesce(p_field,'')), '[^a-z0-9]', '', 'g') AS normalized) AS field_name
$$;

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
        IF required_permission IS NULL OR required_permission = ANY(coalesce(p_permissions, ARRAY[]::text[])) THEN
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

REVOKE ALL ON FUNCTION public.soho_sensitive_field_permission(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.soho_searchable_json(jsonb,text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.soho_sensitive_field_permission(text) TO soho_app;
GRANT EXECUTE ON FUNCTION public.soho_searchable_json(jsonb,text[]) TO soho_app;
