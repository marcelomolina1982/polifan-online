-- LAB ONLY. Real reader definition copied from current project, isolated schema.
-- Synthetic authentication; no production grants or credentials. Not a migration.
BEGIN;
CREATE SCHEMA delta_integration_lab;
CREATE TABLE delta_integration_lab.app_state(id text PRIMARY KEY,data jsonb NOT NULL,updated_at timestamptz NOT NULL);
CREATE TABLE delta_integration_lab.app_state_section_revisions(section_key text PRIMARY KEY,updated_at timestamptz NOT NULL);
CREATE FUNCTION delta_integration_lab.uid() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('lab.synthetic_user',true),'') $$;
INSERT INTO delta_integration_lab.app_state VALUES('main','{"orders":[{"id":"old"}],"movements":[],"cutBatches":[],"customerCatalog":[{"image":"synthetic-private"}],"stockMin":{}}',now()),('order_a','{"collection":"orders","item":{"id":"a","qty":3}}',now()),('movement_m','{"collection":"movements","item":{"id":"m","qty":1}}',now()),('batch_b','{"collection":"cutBatches","item":{"id":"b"}}',now());
INSERT INTO delta_integration_lab.app_state_section_revisions VALUES('orders',now()),('movements',now()),('cutBatches',now());
CREATE OR REPLACE FUNCTION delta_integration_lab.get_v2_sections(p_keys text[])
 RETURNS TABLE(data jsonb, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'delta_integration_lab'
 SET statement_timeout TO '90s'
AS $function$
declare
  v_main jsonb;
  v_updated timestamptz;
  v_out jsonb := '{}'::jsonb;
  k text;
  v_orders jsonb := '[]'::jsonb;
  v_movements jsonb := '[]'::jsonb;
  v_batches jsonb := '[]'::jsonb;
  v_durable_updated timestamptz;
begin
  select a.data,a.updated_at into v_main,v_updated
  from delta_integration_lab.app_state a where a.id='main' limit 1;

  if coalesce(array_length(p_keys,1),0)>0 and (
    'orders'=any(p_keys) or 'movements'=any(p_keys) or 'cutBatches'=any(p_keys)
  ) then
    select
      coalesce(jsonb_agg(s.data->'item' order by s.updated_at) filter (
        where s.data->>'collection'='orders'
          and coalesce((s.data->>'deleted')::boolean,false)=false
          and s.data->'item' is not null
      ),'[]'::jsonb),
      coalesce(jsonb_agg(s.data->'item' order by s.updated_at) filter (
        where s.data->>'collection'='movements'
          and coalesce((s.data->>'deleted')::boolean,false)=false
          and s.data->'item' is not null
      ),'[]'::jsonb),
      coalesce(jsonb_agg(s.data->'item' order by s.updated_at) filter (
        where s.data->>'collection'='cutBatches'
          and coalesce((s.data->>'deleted')::boolean,false)=false
          and s.data->'item' is not null
      ),'[]'::jsonb),
      max(s.updated_at)
    into v_orders,v_movements,v_batches,v_durable_updated
    from delta_integration_lab.app_state s
    where (('orders'=any(p_keys)) and s.id like 'order_%')
       or (('movements'=any(p_keys)) and s.id like 'movement_%')
       or (('cutBatches'=any(p_keys)) and s.id like 'batch_%');
    v_updated := greatest(v_updated,coalesce(v_durable_updated,v_updated));
  end if;

  foreach k in array coalesce(p_keys,array[]::text[]) loop
    if k='orders' then
      v_out := v_out || jsonb_build_object(k,v_orders);
    elsif k='movements' then
      v_out := v_out || jsonb_build_object(k,v_movements);
    elsif k='cutBatches' then
      v_out := v_out || jsonb_build_object(k,v_batches);
    else
      v_out := v_out || jsonb_build_object(k,coalesce(v_main->k,'null'::jsonb));
    end if;
  end loop;

  return query select v_out,v_updated;
end;
$function$;
CREATE FUNCTION delta_integration_lab.get_v2_sections_delta_lab(p_keys text[],p_known jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE out jsonb;
BEGIN
 IF delta_integration_lab.uid() IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE='42501'; END IF;
 IF p_keys IS NULL OR cardinality(p_keys)>32 OR p_known IS NULL OR jsonb_typeof(p_known)<>'object' THEN RAISE EXCEPTION 'invalid request'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(p_keys) k WHERE k IS NULL OR NOT(k=ANY(ARRAY['orders','movements','cutBatches','stockMin','figures','costSettings','packagingStock','clients','quotes','productionClosedDates','packedDeliveryDates','generatedSheets','svgLibrary','svgAnalysisHistory','inventoryRecount','inventoryRecountCloseout','customerSettings','chatbotSettings','catalogCollections','customerReviews','customerPhotos','expenses','incomes','attentionTemplates']))) THEN RAISE EXCEPTION 'unsupported section'; END IF;
 WITH snapshot AS MATERIALIZED (SELECT * FROM delta_integration_lab.get_v2_sections(p_keys)),
 sections AS (SELECT e.key,e.value,pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(e.value::text,'UTF8')),'hex') token,
 coalesce(r.updated_at::text,'') revision FROM snapshot CROSS JOIN LATERAL jsonb_each(snapshot.data) e LEFT JOIN delta_integration_lab.app_state_section_revisions r ON r.section_key=e.key)
 SELECT jsonb_build_object('tokens',coalesce(jsonb_object_agg(key,token),'{}'::jsonb),'revisions',coalesce(jsonb_object_agg(key,revision),'{}'::jsonb),'data',coalesce(jsonb_object_agg(key,value) FILTER(WHERE p_known->>key IS DISTINCT FROM token),'{}'::jsonb)) INTO out FROM sections;
 RETURN out;
END $$;
REVOKE ALL ON FUNCTION delta_integration_lab.get_v2_sections_delta_lab(text[],jsonb) FROM PUBLIC;
DO $$
DECLARE a jsonb;b jsonb;legacy jsonb;
BEGIN
 BEGIN PERFORM delta_integration_lab.get_v2_sections_delta_lab(ARRAY['orders'],'{}'); RAISE EXCEPTION 'anonymous accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'PASS 1: unauthenticated calls refused';
 PERFORM set_config('lab.synthetic_user','synthetic-admin',true);
 SELECT data INTO legacy FROM delta_integration_lab.get_v2_sections(ARRAY['orders','movements','cutBatches','stockMin']);
 a:=delta_integration_lab.get_v2_sections_delta_lab(ARRAY['orders','movements','cutBatches','stockMin'],'{}');
 IF a->'data' IS DISTINCT FROM legacy THEN RAISE EXCEPTION 'legacy reader differs'; END IF;
 RAISE NOTICE 'PASS 2: exact existing reader result preserved';
 b:=delta_integration_lab.get_v2_sections_delta_lab(ARRAY['orders','movements','cutBatches','stockMin'],a->'tokens');
 IF b->'data'<>'{}' THEN RAISE EXCEPTION 'duplicate data'; END IF;
 RAISE NOTICE 'PASS 3: unchanged real-shaped read omits all payload';
 UPDATE delta_integration_lab.app_state SET data=jsonb_set(data,'{item,qty}','4') WHERE id='movement_m';
 b:=delta_integration_lab.get_v2_sections_delta_lab(ARRAY['orders','movements','cutBatches','stockMin'],a->'tokens');
 IF b->'data' IS DISTINCT FROM '{"movements":[{"id":"m","qty":4}]}'::jsonb THEN RAISE EXCEPTION 'direct durable writer missed'; END IF;
 RAISE NOTICE 'PASS 4: actual durable source changes detected without revision bump';
 BEGIN PERFORM delta_integration_lab.get_v2_sections_delta_lab(ARRAY['customerCatalog'],'{}'); RAISE EXCEPTION 'accepted forbidden section'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'unsupported section' THEN RAISE; END IF; END;
 RAISE NOTICE 'PASS 5: full catalog excluded from experimental endpoint';
END $$;
ROLLBACK;
SELECT to_regnamespace('delta_integration_lab') IS NULL AS rollback_clean;
