-- ISOLATED TEST ONLY. No production user IDs or credentials.
BEGIN;
CREATE ROLE lab_anon NOLOGIN;
CREATE ROLE lab_auth NOLOGIN;
CREATE ROLE lab_service NOLOGIN;
CREATE SCHEMA access_lab;
REVOKE ALL ON SCHEMA access_lab FROM PUBLIC;
GRANT USAGE ON SCHEMA access_lab TO lab_anon,lab_auth,lab_service;
CREATE FUNCTION access_lab.uid() RETURNS uuid LANGUAGE sql STABLE SET search_path='' AS $$ SELECT nullif(current_setting('lab.claim_sub',true),'')::uuid $$;
CREATE TABLE access_lab.app_state(id text PRIMARY KEY,data jsonb NOT NULL);
CREATE TABLE access_lab.app_state_section_revisions(section_key text PRIMARY KEY,updated_at timestamptz NOT NULL);
CREATE TABLE access_lab.allowed_admins(user_id uuid PRIMARY KEY);
INSERT INTO access_lab.allowed_admins VALUES('11111111-1111-1111-1111-111111111111');
INSERT INTO access_lab.app_state VALUES ('main','{"orders":[{"id":"synthetic-order"}],"customerCatalog":[{"id":"private-test"}]}');
INSERT INTO access_lab.app_state_section_revisions VALUES('orders',now());
ALTER TABLE access_lab.app_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE access_lab.app_state_section_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE access_lab.allowed_admins ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON access_lab.app_state TO lab_anon,lab_auth;
GRANT SELECT ON access_lab.app_state_section_revisions TO lab_auth;
GRANT SELECT ON access_lab.allowed_admins TO lab_auth;
CREATE POLICY existing_auth_read ON access_lab.app_state FOR SELECT TO lab_auth USING(true);
CREATE POLICY existing_revision_read ON access_lab.app_state_section_revisions FOR SELECT TO lab_auth USING(true);
CREATE POLICY admin_own_row ON access_lab.allowed_admins FOR SELECT TO lab_auth USING(user_id=(select access_lab.uid()));
CREATE FUNCTION access_lab.get_v2_sections(p_keys text[]) RETURNS TABLE(data jsonb,updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(jsonb_object_agg(e.key,e.value),'{}'::jsonb),now() FROM access_lab.app_state s CROSS JOIN LATERAL jsonb_each(s.data)e WHERE s.id='main' AND e.key=ANY(p_keys)
$$;
REVOKE ALL ON FUNCTION access_lab.get_v2_sections(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION access_lab.get_v2_sections(text[]) TO lab_auth;
CREATE FUNCTION access_lab.get_v2_sections_delta_lab(p_keys text[],p_known jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE out jsonb;
BEGIN
 IF access_lab.uid() IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM access_lab.allowed_admins WHERE user_id=access_lab.uid()) THEN RAISE EXCEPTION 'administrator required' USING ERRCODE='42501'; END IF;
 IF p_keys IS NULL OR cardinality(p_keys)>32 OR p_known IS NULL OR jsonb_typeof(p_known)<>'object' THEN RAISE EXCEPTION 'invalid request'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(p_keys) k WHERE k IS NULL OR NOT(k=ANY(ARRAY['orders','movements','cutBatches','stockMin','figures','costSettings','packagingStock','clients','quotes','productionClosedDates','packedDeliveryDates','generatedSheets','svgLibrary','svgAnalysisHistory','inventoryRecount','inventoryRecountCloseout','customerSettings','chatbotSettings','catalogCollections','customerReviews','customerPhotos','expenses','incomes','attentionTemplates']))) THEN RAISE EXCEPTION 'unsupported section'; END IF;
 WITH snapshot AS MATERIALIZED (SELECT * FROM access_lab.get_v2_sections(p_keys)),
 sections AS (SELECT e.key,e.value,pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(e.value::text,'UTF8')),'hex') token,
 coalesce(r.updated_at::text,'') revision FROM snapshot CROSS JOIN LATERAL jsonb_each(snapshot.data) e LEFT JOIN access_lab.app_state_section_revisions r ON r.section_key=e.key)
 SELECT jsonb_build_object('tokens',coalesce(jsonb_object_agg(key,token),'{}'::jsonb),'revisions',coalesce(jsonb_object_agg(key,revision),'{}'::jsonb),'data',coalesce(jsonb_object_agg(key,value) FILTER(WHERE p_known->>key IS DISTINCT FROM token),'{}'::jsonb)) INTO out FROM sections;
 RETURN out;
END $$;
REVOKE ALL ON FUNCTION access_lab.get_v2_sections_delta_lab(text[],jsonb) FROM PUBLIC,lab_anon,lab_auth,lab_service;
GRANT EXECUTE ON FUNCTION access_lab.get_v2_sections_delta_lab(text[],jsonb) TO lab_auth;
SET LOCAL ROLE lab_anon;
DO $$ BEGIN
 IF (SELECT count(*) FROM access_lab.app_state)<>0 THEN RAISE EXCEPTION 'anon sees state'; END IF;
 BEGIN PERFORM access_lab.get_v2_sections_delta_lab(ARRAY['orders'],'{}'); RAISE EXCEPTION 'anon accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'PASS 1: anonymous role denied state and new RPC';
END $$;
RESET ROLE;
SET LOCAL ROLE lab_auth;
DO $$ BEGIN
 PERFORM set_config('lab.claim_sub','',true);
 BEGIN PERFORM access_lab.get_v2_sections_delta_lab(ARRAY['orders'],'{}'); RAISE EXCEPTION 'missing uid accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'PASS 2: authenticated role without valid identity denied';
 PERFORM set_config('lab.claim_sub','22222222-2222-2222-2222-222222222222',true);
 BEGIN PERFORM access_lab.get_v2_sections_delta_lab(ARRAY['orders'],'{}'); RAISE EXCEPTION 'unapproved identity accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF (SELECT count(*) FROM access_lab.allowed_admins)<>0 THEN RAISE EXCEPTION 'admin roster exposed'; END IF;
 BEGIN INSERT INTO access_lab.allowed_admins VALUES('22222222-2222-2222-2222-222222222222'); RAISE EXCEPTION 'self-enrollment accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'PASS 3: unapproved identity cannot read or self-enroll in new endpoint';
 PERFORM set_config('lab.claim_sub','11111111-1111-1111-1111-111111111111',true);
 IF access_lab.get_v2_sections_delta_lab(ARRAY['orders'],'{}')->'data' IS DISTINCT FROM '{"orders":[{"id":"synthetic-order"}]}'::jsonb THEN RAISE EXCEPTION 'admin read failed'; END IF;
 RAISE NOTICE 'PASS 4: approved admin can read';
 BEGIN PERFORM access_lab.get_v2_sections_delta_lab(ARRAY['customerCatalog'],'{}'); RAISE EXCEPTION 'unsupported accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'unsupported section' THEN RAISE; END IF; END;
 RAISE NOTICE 'PASS 5: excluded catalog section remains unavailable';
END $$;
RESET ROLE;
SET LOCAL ROLE lab_service;
DO $$ BEGIN
 BEGIN PERFORM access_lab.get_v2_sections_delta_lab(ARRAY['orders'],'{}'); RAISE EXCEPTION 'service role accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'PASS 6: unrelated role cannot invoke endpoint';
END $$;
RESET ROLE;
DELETE FROM access_lab.allowed_admins;
SET LOCAL ROLE lab_auth;
DO $$ BEGIN
 BEGIN PERFORM access_lab.get_v2_sections_delta_lab(ARRAY['orders'],'{}'); RAISE EXCEPTION 'revoked identity accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'PASS 7: revoked admin denied despite authenticated session';
END $$;
RESET ROLE;
DO $$ BEGIN
 IF has_function_privilege('lab_anon','access_lab.get_v2_sections_delta_lab(text[],jsonb)','EXECUTE') THEN RAISE EXCEPTION 'anon grant'; END IF;
 IF NOT has_function_privilege('lab_auth','access_lab.get_v2_sections_delta_lab(text[],jsonb)','EXECUTE') THEN RAISE EXCEPTION 'auth grant'; END IF;
 RAISE NOTICE 'PASS 8: function grants remain restricted';
END $$;
ROLLBACK;
SELECT to_regnamespace('access_lab') IS NULL AS rollback_clean;
