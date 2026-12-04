-- REVIEW ONLY. NOT A MIGRATION. DO NOT APPLY TO PRODUCTION WITHOUT APPROVAL.
-- Navigation-only endpoint: existing write routes and existing RPCs unchanged.
-- Candidate adapted from the successful disposable PostgreSQL integration test.
-- Prerequisites: verify RLS and grants as authenticated/anon; use isolated project,
-- check actual PostgREST JSON contract, client session lifecycle, latency, CPU.
-- Production auth.uid() and actual RLS have not been exercised by the synthetic test.
-- Rollback: first disable client opt-in, then drop ONLY this new function.
BEGIN;
-- Private, empty by default: an operator must explicitly provision the verified
-- administrative account in the target environment. No automatic enrollment.
CREATE SCHEMA polifan_pilot_private;
REVOKE ALL ON SCHEMA polifan_pilot_private FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA polifan_pilot_private TO authenticated;
CREATE TABLE polifan_pilot_private.allowed_admins(user_id uuid PRIMARY KEY);
ALTER TABLE polifan_pilot_private.allowed_admins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON polifan_pilot_private.allowed_admins FROM PUBLIC,anon,authenticated;
GRANT SELECT ON polifan_pilot_private.allowed_admins TO authenticated;
CREATE POLICY pilot_read_own ON polifan_pilot_private.allowed_admins FOR SELECT TO authenticated USING(user_id=(SELECT auth.uid()));
CREATE FUNCTION public.get_v2_sections_delta_lab(p_keys text[],p_known jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE out jsonb;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM polifan_pilot_private.allowed_admins WHERE user_id=auth.uid()) THEN RAISE EXCEPTION 'administrator required' USING ERRCODE='42501'; END IF;
 IF p_keys IS NULL OR cardinality(p_keys)>32 OR p_known IS NULL OR jsonb_typeof(p_known)<>'object' THEN RAISE EXCEPTION 'invalid request'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(p_keys) k WHERE k IS NULL OR NOT(k=ANY(ARRAY['orders','movements','cutBatches','stockMin','figures','costSettings','packagingStock','clients','quotes','productionClosedDates','packedDeliveryDates','generatedSheets','svgLibrary','svgAnalysisHistory','inventoryRecount','inventoryRecountCloseout','customerSettings','chatbotSettings','catalogCollections','customerReviews','customerPhotos','expenses','incomes','attentionTemplates']))) THEN RAISE EXCEPTION 'unsupported section'; END IF;
 WITH snapshot AS MATERIALIZED (SELECT * FROM public.get_v2_sections(p_keys)),
 sections AS (SELECT e.key,e.value,pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(e.value::text,'UTF8')),'hex') token,
 coalesce(r.updated_at::text,'') revision FROM snapshot CROSS JOIN LATERAL jsonb_each(snapshot.data) e LEFT JOIN public.app_state_section_revisions r ON r.section_key=e.key)
 SELECT jsonb_build_object('tokens',coalesce(jsonb_object_agg(key,token),'{}'::jsonb),'revisions',coalesce(jsonb_object_agg(key,revision),'{}'::jsonb),'data',coalesce(jsonb_object_agg(key,value) FILTER(WHERE p_known->>key IS DISTINCT FROM token),'{}'::jsonb)) INTO out FROM sections;
 RETURN out;
END $$;
REVOKE ALL ON FUNCTION public.get_v2_sections_delta_lab(text[],jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_v2_sections_delta_lab(text[],jsonb) TO authenticated;
-- Targeted read for web request confirmation; preserves the existing atomic writer.
CREATE FUNCTION public.get_web_request_preflight_lab() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $preflight$
DECLARE snapshot jsonb; product_meta jsonb; main_catalog jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM polifan_pilot_private.allowed_admins WHERE user_id=auth.uid()) THEN RAISE EXCEPTION 'administrator required' USING ERRCODE='42501'; END IF;
 SELECT data INTO snapshot FROM public.get_v2_sections(ARRAY['orders','productionClosedDates']);
 SELECT data->'customerCatalog' INTO main_catalog FROM public.app_state WHERE id='main';
 IF jsonb_typeof(snapshot->'orders') IS DISTINCT FROM 'array' OR jsonb_typeof(snapshot->'productionClosedDates') IS DISTINCT FROM 'array' OR jsonb_typeof(main_catalog) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'incomplete preflight'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',e->'id','name',e->'name','category',e->'category') ORDER BY n),'[]'::jsonb) INTO product_meta FROM jsonb_array_elements(main_catalog) WITH ORDINALITY x(e,n);
 RETURN snapshot||jsonb_build_object('customerCatalog',product_meta);
END $preflight$;
REVOKE ALL ON FUNCTION public.get_web_request_preflight_lab() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_web_request_preflight_lab() TO authenticated;
COMMIT;
-- rollback (separate, only if this candidate was actually installed):
-- DROP FUNCTION public.get_web_request_preflight_lab();
-- DROP FUNCTION public.get_v2_sections_delta_lab(text[],jsonb);
-- DROP TABLE polifan_pilot_private.allowed_admins;
-- DROP SCHEMA polifan_pilot_private;
