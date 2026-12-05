-- REVIEW ONLY. Candidate append-only operation for finished IronNest plates.
-- No changes to legacy CAS or to existing inventory records. Do not install yet.
CREATE FUNCTION public.append_finished_cut_lab(p_batch jsonb,p_movements jsonb,p_expected_revisions jsonb)
RETURNS timestamptz LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $append$
DECLARE old_data jsonb; new_data jsonb; k text; actual timestamptz; expected timestamptz; stamp timestamptz;
 bid text; job text; mult integer; actor uuid:=auth.uid();
BEGIN
 IF actor IS NULL OR NOT EXISTS(SELECT 1 FROM polifan_pilot_private.allowed_admins WHERE user_id=actor) THEN RAISE EXCEPTION 'administrator required' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_batch) IS DISTINCT FROM 'object' OR jsonb_typeof(p_movements) IS DISTINCT FROM 'array' OR jsonb_typeof(p_expected_revisions) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid append'; END IF;
 bid:=p_batch->>'id';job:=p_batch->>'sourceJobId';mult:=(p_batch->>'multiplier')::integer;
 IF nullif(btrim(bid),'') IS NULL OR nullif(btrim(job),'') IS NULL OR bid<>btrim(bid) OR mult IS NULL OR mult NOT BETWEEN 1 AND 4 OR p_batch->>'status' IS DISTINCT FROM 'Terminada' OR p_batch->'autoFinished' IS DISTINCT FROM 'true'::jsonb OR nullif(btrim(p_batch->>'number'),'') IS NULL OR jsonb_typeof(p_batch->'items') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'invalid finished batch'; END IF;
 IF jsonb_array_length(p_batch->'items') NOT BETWEEN 1 AND 60 OR jsonb_array_length(p_movements) NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION 'invalid movement count'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_batch->'items') i WHERE jsonb_typeof(i) IS DISTINCT FROM 'object' OR nullif(btrim(i->>'figure'),'') IS NULL OR coalesce(i->>'component','') NOT IN ('complete','tapa','base') OR coalesce((i->>'qty')::numeric,0)<=0 OR (i->>'qty')::numeric<>trunc((i->>'qty')::numeric)) THEN RAISE EXCEPTION 'invalid batch items'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_movements) m WHERE jsonb_typeof(m) IS DISTINCT FROM 'object' OR nullif(btrim(m->>'id'),'') IS NULL OR m->>'id'<>btrim(m->>'id') OR m->>'batchId' IS DISTINCT FROM bid OR m->>'type' IS DISTINCT FROM 'Entrada de corte' OR nullif(btrim(m->>'figure'),'') IS NULL OR coalesce(m->>'component','') NOT IN ('complete','tapa','base') OR coalesce((m->>'qty')::numeric,0)<=0 OR (m->>'qty')::numeric<>trunc((m->>'qty')::numeric)) THEN RAISE EXCEPTION 'invalid movement'; END IF;
 IF (SELECT count(DISTINCT m->>'id') FROM jsonb_array_elements(p_movements) m)<>jsonb_array_length(p_movements) THEN RAISE EXCEPTION 'duplicate movement IDs'; END IF;
 IF EXISTS(
  WITH a AS (SELECT i->>'figure' figure,i->>'component' component,sum((i->>'qty')::numeric)*mult qty FROM jsonb_array_elements(p_batch->'items') i GROUP BY 1,2),
       b AS (SELECT m->>'figure' figure,m->>'component' component,sum((m->>'qty')::numeric) qty FROM jsonb_array_elements(p_movements) m GROUP BY 1,2)
  SELECT 1 FROM a FULL JOIN b USING(figure,component) WHERE a.qty IS DISTINCT FROM b.qty
 ) THEN RAISE EXCEPTION 'movement quantities do not match batch'; END IF;
 SELECT data INTO old_data FROM public.app_state WHERE id='main' FOR UPDATE;
 IF old_data IS NULL OR jsonb_typeof(old_data->'cutBatches') IS DISTINCT FROM 'array' OR jsonb_typeof(old_data->'movements') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'incomplete main'; END IF;
 FOREACH k IN ARRAY ARRAY['cutBatches','movements'] LOOP
  IF NOT(p_expected_revisions?k) THEN RAISE EXCEPTION 'missing expected revision'; END IF;
  SELECT updated_at INTO actual FROM public.app_state_section_revisions WHERE section_key=k;
  expected:=nullif(p_expected_revisions->>k,'')::timestamptz;
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Conflicto de sincronización en %',k; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(old_data->'cutBatches') b WHERE b->>'id'=bid OR b->>'sourceJobId'=job OR b->>'number'=p_batch->>'number')
 OR EXISTS(SELECT 1 FROM public.app_state d WHERE d.id='batch_'||bid OR (d.id LIKE 'batch_%' AND (d.data->'item'->>'sourceJobId'=job OR d.data->'item'->>'number'=p_batch->>'number'))) THEN RAISE EXCEPTION 'duplicate batch/job/number'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_movements) m JOIN jsonb_array_elements(old_data->'movements') o ON m->>'id'=o->>'id')
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_movements) m JOIN public.app_state d ON d.id='movement_'||(m->>'id')) THEN RAISE EXCEPTION 'existing movement ID'; END IF;
 -- Main and both durable collections change in the SAME transaction.
 stamp:=clock_timestamp();
 new_data:=old_data||jsonb_build_object('cutBatches',(old_data->'cutBatches')||jsonb_build_array(p_batch),'movements',(old_data->'movements')||p_movements);
 INSERT INTO public.app_state(id,data,updated_at,updated_by) VALUES('batch_'||bid,jsonb_build_object('collection','cutBatches','item',p_batch),stamp,actor);
 INSERT INTO public.app_state(id,data,updated_at,updated_by)
 SELECT 'movement_'||(m->>'id'),jsonb_build_object('collection','movements','item',m),stamp,actor FROM jsonb_array_elements(p_movements) m;
 UPDATE public.app_state SET data=new_data,updated_at=stamp,updated_by=actor WHERE id='main';
 INSERT INTO public.app_state_section_revisions(section_key,updated_at) VALUES('cutBatches',stamp),('movements',stamp)
 ON CONFLICT(section_key) DO UPDATE SET updated_at=excluded.updated_at;
 RETURN stamp;
END $append$;
REVOKE ALL ON FUNCTION public.append_finished_cut_lab(jsonb,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.append_finished_cut_lab(jsonb,jsonb,jsonb) TO authenticated;
