BEGIN;
-- Solo lo stato della chiave presentata. Nessun accesso al registro.
CREATE FUNCTION public.device_profile() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((
    SELECT CASE WHEN d.revoked_at IS NOT NULL THEN jsonb_build_object('status','revoked')
      ELSE jsonb_build_object('status','active','person',CASE
        WHEN lower(d.label) ~ '(^|-)matteo$' THEN 'Matteo'
        WHEN lower(d.label) ~ '(^|-)elena$' THEN 'Elena'
      END) END
    FROM public.devices d
    WHERE public.device_token() IS NOT NULL AND d.token_hash = public.device_token_hash()
  ),jsonb_build_object('status','invalid'));
$$;
REVOKE ALL ON FUNCTION public.device_profile() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.device_profile() TO anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
