\set ON_ERROR_STOP on
BEGIN;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE SCHEMA polifan_pilot_private;
CREATE TABLE polifan_pilot_private.allowed_admins(user_id uuid PRIMARY KEY);
INSERT INTO polifan_pilot_private.allowed_admins VALUES('00000000-0000-0000-0000-000000000001');
GRANT USAGE ON SCHEMA polifan_pilot_private TO authenticated;
GRANT SELECT ON polifan_pilot_private.allowed_admins TO authenticated;
CREATE TABLE public.app_state(id text PRIMARY KEY,data jsonb NOT NULL,updated_at timestamptz,updated_by uuid);
CREATE TABLE public.app_state_section_revisions(section_key text PRIMARY KEY,updated_at timestamptz);
GRANT SELECT,INSERT,UPDATE ON public.app_state,public.app_state_section_revisions TO authenticated;
INSERT INTO public.app_state(id,data,updated_at)
SELECT 'movement_m'||n,jsonb_build_object('collection','movements','item',jsonb_build_object('id','m'||n,'qty',1)),'2026-12-04T00:00:00Z' FROM generate_series(1,3524) n;
INSERT INTO public.app_state(id,data,updated_at)
SELECT 'batch_b'||n,jsonb_build_object('collection','cutBatches','item',jsonb_build_object('id','b'||n,'number',n::text)),'2026-12-04T00:00:00Z' FROM generate_series(1,343) n;
INSERT INTO public.app_state
SELECT 'main',jsonb_build_object('orders','[{"id":"order-protected"}]'::jsonb,'customerCatalog','[{"id":"catalog-protected"}]'::jsonb,
'movements',(SELECT jsonb_agg(data->'item' ORDER BY id) FROM public.app_state WHERE id LIKE 'movement_%'),
'cutBatches',(SELECT jsonb_agg(data->'item' ORDER BY id) FROM public.app_state WHERE id LIKE 'batch_%')),'2026-12-04T00:00:00Z',null;
INSERT INTO public.app_state_section_revisions VALUES('movements','2026-12-04T00:00:00Z'),('cutBatches','2026-12-04T00:00:00Z'),('orders','2026-12-04T00:00:00Z');
CREATE TEMP TABLE before_rows AS SELECT * FROM public.app_state WHERE id<>'main';
CREATE TEMP TABLE before_main AS SELECT data FROM public.app_state WHERE id='main';
CREATE TABLE public.write_audit(id text,op text);
CREATE FUNCTION public.audit_writes() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO public.write_audit VALUES(NEW.id,TG_OP);RETURN NEW;END $$;
CREATE TRIGGER audit AFTER INSERT OR UPDATE ON public.app_state FOR EACH ROW EXECUTE FUNCTION public.audit_writes();
GRANT INSERT,SELECT ON public.write_audit TO authenticated;
\ir inventory-append-candidate.sql
DO $$ BEGIN
 IF has_function_privilege('anon','public.append_finished_cut_lab(jsonb,jsonb,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'public privilege';END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('test.uid','00000000-0000-0000-0000-000000000001',true);
DO $test$
DECLARE batch jsonb:='{"id":"newbatch","sourceJobId":"job1","number":"344","status":"Terminada","autoFinished":true,"multiplier":2,"items":[{"figure":"Mate","component":"tapa","qty":2},{"figure":"Mate","component":"base","qty":1},{"figure":"Copa","component":"complete","qty":1},{"figure":"Reno","component":"complete","qty":1}]}';
moves jsonb:='[{"id":"new1","batchId":"newbatch","type":"Entrada de corte","figure":"Mate","component":"tapa","qty":4},{"id":"new2","batchId":"newbatch","type":"Entrada de corte","figure":"Mate","component":"base","qty":2},{"id":"new3","batchId":"newbatch","type":"Entrada de corte","figure":"Copa","component":"complete","qty":2},{"id":"new4","batchId":"newbatch","type":"Entrada de corte","figure":"Reno","component":"complete","qty":2}]';
rev jsonb:='{"movements":"2026-12-04T00:00:00Z","cutBatches":"2026-12-04T00:00:00Z"}'; latest jsonb;
BEGIN
 BEGIN PERFORM public.append_finished_cut_lab(batch,jsonb_set(moves,'{0,qty}','2'),rev);RAISE EXCEPTION 'unexpected success'; EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%quantities do not match%' THEN RAISE;END IF; END;
 IF (SELECT count(*) FROM public.write_audit)<>0 THEN RAISE EXCEPTION 'bad quantity wrote records'; END IF;
 PERFORM public.append_finished_cut_lab(batch,moves,rev);
 IF (SELECT count(*) FROM public.write_audit WHERE op='INSERT')<>5 OR (SELECT count(*) FROM public.write_audit WHERE op='UPDATE')<>1 THEN RAISE EXCEPTION 'unexpected write count'; END IF;
 RAISE NOTICE 'PASS: 3524 existing movements and 343 existing batches not rewritten; only 5 inserts + 1 main update';
 BEGIN PERFORM public.append_finished_cut_lab(batch,moves,rev);RAISE EXCEPTION 'unexpected success'; EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%Conflicto de sincronización%' THEN RAISE; END IF; END;
 SELECT jsonb_object_agg(section_key,updated_at::text) INTO latest FROM public.app_state_section_revisions WHERE section_key IN ('movements','cutBatches');
 BEGIN PERFORM public.append_finished_cut_lab(batch,moves,latest);RAISE EXCEPTION 'unexpected success'; EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%duplicate batch/job/number%' THEN RAISE; END IF; END;
 RAISE NOTICE 'PASS: stale revisions and duplicate job rejected';
 PERFORM set_config('test.uid','00000000-0000-0000-0000-000000000002',true);
 BEGIN PERFORM public.append_finished_cut_lab(batch,moves,latest);RAISE EXCEPTION 'unexpected success'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'PASS: unenrolled account denied';
END $test$;
RESET ROLE;
DO $test$ BEGIN
 IF EXISTS(SELECT * FROM before_rows EXCEPT SELECT * FROM public.app_state WHERE id<>'main') THEN RAISE EXCEPTION 'old durable row changed'; END IF;
 IF EXISTS(SELECT 1 FROM public.app_state a CROSS JOIN before_main b WHERE a.id='main' AND (a.data-'movements'-'cutBatches') IS DISTINCT FROM (b.data-'movements'-'cutBatches')) THEN RAISE EXCEPTION 'other sections changed'; END IF;
 IF (SELECT jsonb_array_length(data->'movements') FROM public.app_state WHERE id='main')<>3528 OR (SELECT jsonb_array_length(data->'cutBatches') FROM public.app_state WHERE id='main')<>344 THEN RAISE EXCEPTION 'main mismatch';END IF;
 IF (SELECT updated_at FROM public.app_state_section_revisions WHERE section_key='orders')<>'2026-12-04T00:00:00Z'::timestamptz THEN RAISE EXCEPTION 'orders revision touched';END IF;
 RAISE NOTICE 'PASS: historical records, unrelated sections and revisions preserved';
END $test$;
ROLLBACK;
