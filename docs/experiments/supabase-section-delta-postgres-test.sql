-- Disposable PostgreSQL experiment only; no production connections.
BEGIN;
CREATE SCHEMA sync_lab;
CREATE TABLE sync_lab.sections(k text PRIMARY KEY,payload jsonb NOT NULL,revision bigint NOT NULL);
INSERT INTO sync_lab.sections
SELECT 'movements',jsonb_agg(jsonb_build_object('id',g,'qty',1) ORDER BY g),1 FROM generate_series(1,3454) g;
INSERT INTO sync_lab.sections VALUES ('orders','[{"id":1,"qty":3}]',1),('cutBatches','[{"id":1,"qty":2}]',1);
-- One statement produces both validators and data. Never reuse a cached
-- value only because a revision timestamp happens to match.
CREATE FUNCTION sync_lab.read_delta(wanted text[],known jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH snapshots AS (
 SELECT k,payload,revision,pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(payload::text,'UTF8')),'hex') AS token
 FROM sync_lab.sections WHERE k=ANY(wanted)
 ), delta AS (
 SELECT k,payload,revision,token FROM snapshots
 )
 SELECT jsonb_build_object(
 'tokens',coalesce(jsonb_object_agg(k,token),'{}'::jsonb),
 'revisions',coalesce(jsonb_object_agg(k,revision),'{}'::jsonb),
 'data',coalesce(jsonb_object_agg(k,payload) FILTER(WHERE known->>k IS DISTINCT FROM token),'{}'::jsonb))
 FROM delta
$$;
DO $$
DECLARE first jsonb; next jsonb; old_bytes integer; delta_bytes integer;
BEGIN
 first:=sync_lab.read_delta(ARRAY['movements','orders','cutBatches'],'{}');
 IF jsonb_array_length(first->'data'->'movements')<>3454 THEN RAISE EXCEPTION 'initial'; END IF;
 RAISE NOTICE 'PASS 1: initial snapshot contains all requested sections';
 old_bytes:=octet_length(first::text);
 next:=sync_lab.read_delta(ARRAY['movements','orders','cutBatches'],first->'tokens');
 IF next->'data'<>'{}' OR next->'tokens'<>first->'tokens' THEN RAISE EXCEPTION 'unchanged'; END IF;
 delta_bytes:=octet_length(next::text);
 RAISE NOTICE 'PASS 2: unchanged snapshot % -> % JSON bytes',old_bytes,delta_bytes;
 UPDATE sync_lab.sections SET payload='[{"id":1,"qty":4}]',revision=2 WHERE k='orders';
 next:=sync_lab.read_delta(ARRAY['movements','orders','cutBatches'],first->'tokens');
 IF next->'data'<> '{"orders":[{"id":1,"qty":4}]}' OR next->'revisions'->>'orders'<>'2' THEN RAISE EXCEPTION 'changed'; END IF;
 RAISE NOTICE 'PASS 3: only changed section returned with matching revision';
 first:=next;
 UPDATE sync_lab.sections SET payload='[{"id":1,"qty":8}]' WHERE k='orders';
 next:=sync_lab.read_delta(ARRAY['orders'],first->'tokens');
 IF next->'data'<> '{"orders":[{"id":1,"qty":8}]}' OR next->'tokens'->>'orders'=first->'tokens'->>'orders' THEN RAISE EXCEPTION 'same revision'; END IF;
 RAISE NOTICE 'PASS 4: direct writer without revision change still detected';
 first:=next;
 UPDATE sync_lab.sections SET payload='[]' WHERE k='orders';
 next:=sync_lab.read_delta(ARRAY['orders'],first->'tokens');
 IF next->'data'<> '{"orders":[]}' THEN RAISE EXCEPTION 'empty collection'; END IF;
 RAISE NOTICE 'PASS 5: empty collection is a real change';
 next:=sync_lab.read_delta(ARRAY['orders','missing'],'{}');
 IF next->'tokens'?'missing' OR next->'data'?'missing' THEN RAISE EXCEPTION 'unknown section'; END IF;
 RAISE NOTICE 'PASS 6: missing section not silently invented';
 next:=sync_lab.read_delta(ARRAY['orders','orders'],'{}');
 IF next->'data'<> '{"orders":[]}' THEN RAISE EXCEPTION 'duplicates'; END IF;
 RAISE NOTICE 'PASS 7: duplicate requested keys do not duplicate payload';
END $$;
ROLLBACK;
SELECT to_regnamespace('sync_lab') IS NULL AS rollback_clean;
