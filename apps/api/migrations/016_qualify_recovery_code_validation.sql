CREATE OR REPLACE FUNCTION public.soho_rotate_account_recovery_codes(
  p_user_id uuid, p_code_hashes text[], p_request_id text, p_source_ip inet, p_user_agent text
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE recovery_hash text;
BEGIN
  IF coalesce(array_length(p_code_hashes,1),0) <> 10
     OR (SELECT count(DISTINCT codes.code_hash) FROM unnest(p_code_hashes) AS codes(code_hash)) <> 10
     OR EXISTS (SELECT 1 FROM unnest(p_code_hashes) AS codes(code_hash) WHERE codes.code_hash !~ '^[a-f0-9]{64}$') THEN
    RAISE EXCEPTION 'invalid recovery code batch';
  END IF;
  PERFORM 1 FROM public.users WHERE id=p_user_id AND active=true FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'account is unavailable'; END IF;
  DELETE FROM public.account_recovery_codes WHERE user_id=p_user_id;
  FOREACH recovery_hash IN ARRAY p_code_hashes LOOP
    INSERT INTO public.account_recovery_codes(user_id,code_hash,expires_at) VALUES (p_user_id,recovery_hash,now()+interval '365 days');
  END LOOP;
  INSERT INTO public.auth_security_events(user_id,event_type,source_ip,user_agent,request_id)
  VALUES (p_user_id,'recovery_codes_rotated',p_source_ip,left(p_user_agent,200),left(p_request_id,100));
END
$$;
REVOKE ALL ON FUNCTION public.soho_rotate_account_recovery_codes(uuid,text[],text,inet,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.soho_rotate_account_recovery_codes(uuid,text[],text,inet,text) TO soho_app;
