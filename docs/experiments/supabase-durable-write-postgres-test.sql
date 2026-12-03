-- EXPERIMENT ONLY: synthetic PostgreSQL 17 data, never run on production.
BEGIN;
CREATE SCHEMA write_lab;
CREATE TABLE write_lab.records(id text PRIMARY KEY,data jsonb NOT NULL,updated_at timestamptz NOT NULL);
CREATE TABLE write_lab.revisions(section_key text PRIMARY KEY,rev bigint NOT NULL);
CREATE TEMP TABLE write_counts(id text);
CREATE FUNCTION write_lab.count_write() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN INSERT INTO pg_temp.write_counts VALUES(NEW.id); RETURN NEW; END $$;
CREATE TRIGGER count_write AFTER INSERT OR UPDATE ON write_lab.records FOR EACH ROW EXECUTE FUNCTION write_lab.count_write();
INSERT INTO write_lab.records VALUES('main','{"movements":[],"cutBatches":[],"orders":[{"id":"order-protected","trackingToken":"synthetic-token"}]}'::jsonb,now());
INSERT INTO write_lab.revisions VALUES('movements',0),('cutBatches',0),('orders',0);
-- Experiment only, equivalent lock/revision discipline; no production grants.
CREATE FUNCTION write_lab.patch(section text, incoming jsonb, expected bigint) RETURNS bigint
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE old_data jsonb; prefix text; current_rev bigint; stamp timestamptz:=clock_timestamp();
BEGIN
 IF section NOT IN ('movements','cutBatches') THEN RAISE EXCEPTION 'protected section'; END IF;
 IF jsonb_typeof(incoming) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'invalid array'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(incoming) e WHERE nullif(btrim(e->>'id'),'') IS NULL)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(incoming) e GROUP BY btrim(e->>'id') HAVING count(*)>1)
 THEN RAISE EXCEPTION 'invalid ids'; END IF;
 prefix:=CASE WHEN section='movements' THEN 'movement_' ELSE 'batch_' END;
 SELECT data INTO old_data FROM write_lab.records WHERE id='main' FOR UPDATE;
 SELECT rev INTO current_rev FROM write_lab.revisions WHERE section_key=section;
 IF current_rev IS DISTINCT FROM expected THEN RAISE EXCEPTION 'stale revision'; END IF;
 INSERT INTO write_lab.records(id,data,updated_at)
 SELECT prefix||btrim(e->>'id'),jsonb_build_object('collection',section,'item',e),stamp
 FROM jsonb_array_elements(incoming) e
 ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at
 WHERE write_lab.records.data IS DISTINCT FROM excluded.data;
 INSERT INTO write_lab.records(id,data,updated_at)
 SELECT prefix||btrim(e->>'id'),jsonb_build_object('collection',section,'deleted',true,'deletedId',btrim(e->>'id'),'deletedAt',stamp),stamp
 FROM jsonb_array_elements(old_data->section) e
 WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(incoming) n WHERE btrim(n->>'id')=btrim(e->>'id'))
 ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at
 WHERE write_lab.records.data IS DISTINCT FROM excluded.data;
 UPDATE write_lab.records SET data=jsonb_set(old_data,ARRAY[section],incoming),updated_at=stamp WHERE id='main';
 UPDATE write_lab.revisions SET rev=rev+1 WHERE section_key=section RETURNING rev INTO current_rev;
 RETURN current_rev;
END $$;
-- Preserve explicit main-array ordinal rather than mutable per-row write time.
-- Durable-only active records remain visible at end. Tombstones never return.
CREATE FUNCTION write_lab.read_section(section text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH m AS (SELECT data FROM write_lab.records WHERE id='main'),
 ord AS (SELECT btrim(e.item->>'id') id,e.n FROM m CROSS JOIN LATERAL jsonb_array_elements(m.data->section) WITH ORDINALITY e(item,n)),
 active AS (SELECT r.data->'item' item,r.id,r.updated_at,btrim(r.data->'item'->>'id') item_id FROM write_lab.records r
 WHERE r.data->>'collection'=section AND coalesce((r.data->>'deleted')::boolean,false)=false AND r.data->'item' IS NOT NULL)
 SELECT coalesce(jsonb_agg(a.item ORDER BY o.n NULLS LAST,a.updated_at,a.id),'[]'::jsonb)
 FROM active a LEFT JOIN ord o ON o.id=a.item_id
$$;
DO $$
DECLARE m jsonb;b jsonb; changed jsonb; protected jsonb; result jsonb; n bigint; old_stamp timestamptz;
BEGIN
 SELECT jsonb_agg(jsonb_build_object('id',g::text,'qty',1) ORDER BY g) INTO m FROM generate_series(1,3454) g;
 SELECT jsonb_agg(jsonb_build_object('id',g::text,'qty',2) ORDER BY g DESC) INTO b FROM generate_series(1,340) g;
 SELECT data->'orders' INTO protected FROM write_lab.records WHERE id='main';
 PERFORM write_lab.patch('movements',m,0);
 PERFORM write_lab.patch('cutBatches',b,0);
 IF write_lab.read_section('movements')<>m OR write_lab.read_section('cutBatches')<>b THEN RAISE EXCEPTION 'initial order'; END IF;
 RAISE NOTICE 'PASS 1: 3794 synthetic records and explicit order';
 TRUNCATE pg_temp.write_counts;
 PERFORM write_lab.patch('movements',m,1);
 PERFORM write_lab.patch('cutBatches',b,1);
 SELECT count(*) INTO n FROM pg_temp.write_counts WHERE id<>'main';
 IF n<>0 THEN RAISE EXCEPTION 'unchanged rows rewritten'; END IF;
 RAISE NOTICE 'PASS 2: 3794 unchanged rows, zero durable writes';
 TRUNCATE pg_temp.write_counts;
 SELECT updated_at INTO old_stamp FROM write_lab.records WHERE id='movement_2';
 changed:=jsonb_set(m,'{0,qty}','3');
 PERFORM write_lab.patch('movements',changed,2);
 IF (SELECT count(*) FROM pg_temp.write_counts WHERE id<>'main')<>1 OR write_lab.read_section('movements')<>changed OR (SELECT updated_at FROM write_lab.records WHERE id='movement_2')<>old_stamp THEN RAISE EXCEPTION 'single change'; END IF;
 RAISE NOTICE 'PASS 3: one changed movement, one durable write';
 BEGIN PERFORM write_lab.patch('movements',m,2); RAISE EXCEPTION 'accepted stale';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'stale revision' THEN RAISE; END IF; END;
 IF write_lab.read_section('movements')<>changed THEN RAISE EXCEPTION 'stale overwrite'; END IF;
 RAISE NOTICE 'PASS 4: stale revision rejected';
 TRUNCATE pg_temp.write_counts;
 -- A separate computer can save a different section using its own valid revision.
 PERFORM write_lab.patch('cutBatches',jsonb_set(b,'{0,qty}','4'),2);
 IF (SELECT count(*) FROM pg_temp.write_counts WHERE id<>'main')<>1 OR write_lab.read_section('movements')<>changed THEN RAISE EXCEPTION 'other section'; END IF;
 RAISE NOTICE 'PASS 5: independent section revision preserved';
 TRUNCATE pg_temp.write_counts;
 changed:=changed-0;
 PERFORM write_lab.patch('movements',changed,3);
 IF (SELECT count(*) FROM pg_temp.write_counts WHERE id<>'main')<>1 OR write_lab.read_section('movements')<>changed OR (SELECT data->>'deleted' FROM write_lab.records WHERE id='movement_1')<>'true' THEN RAISE EXCEPTION 'tombstone'; END IF;
 RAISE NOTICE 'PASS 6: logical deletion only touches deleted record';
 PERFORM write_lab.patch('movements',m,4);
 IF write_lab.read_section('movements')<>m THEN RAISE EXCEPTION 'restore'; END IF;
 RAISE NOTICE 'PASS 7: restoring logical deletion';
 TRUNCATE pg_temp.write_counts;
 SELECT jsonb_agg(e ORDER BY (e->>'id')::int DESC) INTO result FROM jsonb_array_elements(m) e;
 PERFORM write_lab.patch('movements',result,5);
 IF write_lab.read_section('movements')<>result OR (SELECT count(*) FROM pg_temp.write_counts WHERE id<>'main')<>0 THEN RAISE EXCEPTION 'reorder'; END IF;
 RAISE NOTICE 'PASS 8: explicit reorder without rewriting durable rows';
 BEGIN PERFORM write_lab.patch('movements','[{"id":"1"},{"id":"1"}]',6); RAISE EXCEPTION 'accepted duplicate';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'invalid ids' THEN RAISE; END IF; END;
 RAISE NOTICE 'PASS 9: duplicate ids rejected';
 INSERT INTO write_lab.records VALUES('movement_extra','{"collection":"movements","item":{"id":"extra","qty":1}}',now());
 IF jsonb_array_length(write_lab.read_section('movements'))<>3455 OR write_lab.read_section('movements')->-1->>'id'<>'extra' THEN RAISE EXCEPTION 'durable-only missing'; END IF;
 RAISE NOTICE 'PASS 10: durable-only record retained';
 IF (SELECT data->'orders' FROM write_lab.records WHERE id='main')<>protected OR (SELECT rev FROM write_lab.revisions WHERE section_key='orders')<>0 THEN RAISE EXCEPTION 'orders modified'; END IF;
 RAISE NOTICE 'PASS 11: protected orders untouched';
END $$;
ROLLBACK;
SELECT to_regnamespace('write_lab') IS NULL AS rollback_clean;
