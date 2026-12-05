-- Candidate only. Separate read-only endpoint, never replaces the full catalog.
-- Call only for non-catalog-editing views after auditing their fields.
CREATE FUNCTION public.get_v2_sections_slim_lab(p_keys text[],p_known jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $slim$
DECLARE out jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM polifan_pilot_private.allowed_admins WHERE user_id=auth.uid()) THEN RAISE EXCEPTION 'administrator required' USING ERRCODE='42501'; END IF;
 IF p_keys IS NULL OR cardinality(p_keys)>32 OR p_known IS NULL OR jsonb_typeof(p_known)<>'object' THEN RAISE EXCEPTION 'invalid request'; END IF;
 IF NOT('customerCatalog'=ANY(p_keys)) OR EXISTS(SELECT 1 FROM unnest(p_keys) k WHERE k IS NULL OR NOT(k=ANY(ARRAY['orders','movements','stockMin','figures','cutBatches','clients','quotes','productionClosedDates','generatedSheets','svgLibrary','customerCatalog']))) THEN RAISE EXCEPTION 'unsupported section'; END IF;
 WITH snapshot AS MATERIALIZED (SELECT * FROM public.get_v2_sections(p_keys)),
 raw_sections AS (
  SELECT e.key,e.value FROM snapshot CROSS JOIN LATERAL jsonb_each(snapshot.data) e
 ), slim_sections AS (
  SELECT key,CASE WHEN key='customerCatalog' THEN
    (SELECT coalesce(jsonb_agg(item-'image'-'imageData'-'photo' ORDER BY n),'[]'::jsonb) FROM jsonb_array_elements(value) WITH ORDINALITY x(item,n))
    ELSE value END AS value FROM raw_sections
 ), sections AS (
  SELECT e.key,e.value,encode(sha256(convert_to(e.value::text,'UTF8')),'hex') token,
    coalesce(r.updated_at::text,'') revision FROM slim_sections e LEFT JOIN public.app_state_section_revisions r ON r.section_key=e.key
 )
 SELECT jsonb_build_object('tokens',coalesce(jsonb_object_agg(key,token),'{}'::jsonb),'revisions',coalesce(jsonb_object_agg(key,revision),'{}'::jsonb),'data',coalesce(jsonb_object_agg(key,value) FILTER(WHERE p_known->>key IS DISTINCT FROM token),'{}'::jsonb)) INTO out FROM sections;
 IF NOT (out->'tokens'?'customerCatalog') THEN RAISE EXCEPTION 'missing catalog'; END IF;
 RETURN out;
END $slim$;
REVOKE ALL ON FUNCTION public.get_v2_sections_slim_lab(text[],jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_v2_sections_slim_lab(text[],jsonb) TO authenticated;
