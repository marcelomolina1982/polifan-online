\set ON_ERROR_STOP on
BEGIN;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.uid',true),'')::uuid$$;
GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE SCHEMA polifan_pilot_private;
CREATE TABLE polifan_pilot_private.allowed_admins(user_id uuid PRIMARY KEY);
INSERT INTO polifan_pilot_private.allowed_admins VALUES('00000000-0000-0000-0000-000000000001');
GRANT USAGE ON SCHEMA polifan_pilot_private TO authenticated;
GRANT SELECT ON polifan_pilot_private.allowed_admins TO authenticated;
CREATE TABLE public.app_state(id text PRIMARY KEY,data jsonb NOT NULL,updated_at timestamptz);
CREATE TABLE public.app_state_section_revisions(section_key text PRIMARY KEY,updated_at timestamptz);
INSERT INTO public.app_state VALUES('main',jsonb_build_object(
'customerCatalog',(SELECT jsonb_agg(jsonb_build_object('id','product-'||n,'name','Test '||n,'category','Golosinas','priceUnit',n,'measure','5x5','image',CASE WHEN n<=36 THEN repeat('x',616472) ELSE '' END,'imageRef','original') ORDER BY n) FROM generate_series(1,168) n),
'orders','[{"id":"test-order"}]'::jsonb,'movements','[{"id":"test-move"}]'::jsonb),now());
INSERT INTO public.app_state_section_revisions VALUES('orders',now()),('movements',now()),('customerCatalog',now());
GRANT SELECT ON public.app_state,public.app_state_section_revisions TO authenticated;
CREATE FUNCTION public.get_v2_sections(p_keys text[]) RETURNS TABLE(data jsonb,updated_at timestamptz) LANGUAGE sql STABLE AS $$SELECT (SELECT jsonb_object_agg(key,value) FROM jsonb_each(a.data) WHERE key=ANY(p_keys)),a.updated_at FROM public.app_state a WHERE id='main'$$;
\ir catalog-slim-sections-candidate.sql
DO $$BEGIN IF has_function_privilege('anon','public.get_v2_sections_slim_lab(text[],jsonb)','EXECUTE') OR has_function_privilege('service_role','public.get_v2_sections_slim_lab(text[],jsonb)','EXECUTE') THEN RAISE EXCEPTION 'unexpected grant'; END IF; END$$;
SET LOCAL ROLE authenticated;
SELECT set_config('test.uid','00000000-0000-0000-0000-000000000001',true);
DO $test$
DECLARE a jsonb;b jsonb;full_data jsonb;expected jsonb;
BEGIN
 SELECT data INTO full_data FROM public.get_v2_sections(ARRAY['orders','movements','customerCatalog']);
 a:=public.get_v2_sections_slim_lab(ARRAY['orders','movements','customerCatalog'],'{}');
 SELECT jsonb_agg(item-'image'-'imageData'-'photo' ORDER BY n) INTO expected FROM jsonb_array_elements(full_data->'customerCatalog') WITH ORDINALITY x(item,n);
 IF a->'data'->'customerCatalog' IS DISTINCT FROM expected OR a->'data'->'orders' IS DISTINCT FROM full_data->'orders' OR a->'data'->'movements' IS DISTINCT FROM full_data->'movements' THEN RAISE EXCEPTION 'data mismatch'; END IF;
 IF jsonb_array_length(expected)<>168 OR octet_length(a::text)>100000 THEN RAISE EXCEPTION 'size/count'; END IF;
 b:=public.get_v2_sections_slim_lab(ARRAY['orders','movements','customerCatalog'],a->'tokens');
 IF b->'data'<>'{}'::jsonb THEN RAISE EXCEPTION 'unchanged data repeated'; END IF;
 RAISE NOTICE 'PASS: synthetic full % bytes -> slim % bytes -> unchanged % bytes',octet_length(full_data::text),octet_length(a::text),octet_length(b::text);
 BEGIN PERFORM public.get_v2_sections_slim_lab(ARRAY['customerCatalog','expenses'],'{}');RAISE EXCEPTION 'unexpected success'; EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%unsupported section%' THEN RAISE;END IF;END;
 PERFORM set_config('test.uid','00000000-0000-0000-0000-000000000002',true);
 BEGIN PERFORM public.get_v2_sections_slim_lab(ARRAY['customerCatalog'],'{}');RAISE EXCEPTION 'unexpected success'; EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 RAISE NOTICE 'PASS: unsupported sections and unenrolled accounts rejected';
END $test$;
RESET ROLE;
DO $$BEGIN IF (SELECT octet_length(data->'customerCatalog'->0->>'image') FROM public.app_state WHERE id='main')<>616472 THEN RAISE EXCEPTION 'original modified';END IF;RAISE NOTICE 'PASS: originals unchanged';END$$;
ROLLBACK;
