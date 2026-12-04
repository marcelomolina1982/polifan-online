-- REVIEW ONLY. NOT A MIGRATION. DO NOT APPLY TO PRODUCTION WITHOUT APPROVAL.
-- Navigation-only endpoint: existing write routes and existing RPCs unchanged.
-- Candidate adapted from the successful disposable PostgreSQL integration test.
-- Prerequisites: verify RLS and grants as authenticated/anon; use isolated project,
-- check actual PostgREST JSON contract, client session lifecycle, latency, CPU.
-- Production auth.uid() and actual RLS have not been exercised by the synthetic test.
-- Rollback: first disable client opt-in, then drop ONLY this new function.
BEGIN;
CREATE FUNCTION public.get_v2_sections_delta_lab(p_keys text[],p_known jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE out jsonb;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE='42501'; END IF;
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
COMMIT;
-- rollback (separate, only if this candidate was actually installed):
-- DROP FUNCTION public.get_v2_sections_delta_lab(text[],jsonb);
