CREATE OR REPLACE FUNCTION public.soho_sensitive_field_permission(p_field text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog, public
AS $$
  SELECT CASE
    WHEN normalized ~ '(salary|compensation|grossband|grosspay|netpay|payroll|payrate|bonus|deduction|basepay|hourlyrate|wage|overtime|commission|allowance)' THEN 'people:payroll-read'
    WHEN normalized ~ '(bank|accountnumber|accountno|ifsc|iban|swift|routingnumber|card(number|holder|securitycode|verification|cvv)|creditcard|debitcard)' THEN 'books:bank-read'
    WHEN normalized ~ '(nationalid|governmentid|taxid|taxnumber|aadhaar|ssn|socialsecurity|passport|personalid|drivinglicense|licenseid|voterid|identitynumber|dateofbirth|birthdate)' OR normalized = 'pan' OR normalized ~ '(pan(id|number|identifier|value)?$|taxpan)' THEN 'people:personal-id-read'
    WHEN normalized ~ '(secret|password|token|credential|apikey|accesskey|privatekey)' THEN 'crm:secret-read'
    ELSE NULL
  END
  FROM (SELECT regexp_replace(lower(coalesce(p_field,'')), '[^a-z0-9]', '', 'g') AS normalized) AS field_name
$$;
