-- Run ONLY on a fresh disposable PostgreSQL database. Uses real candidate file.
-- No production credentials, no real records, simulated auth.uid().
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO authenticated,anon;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE SET search_path='' AS $uid$ SELECT nullif(current_setting('lab.claim_sub',true),'')::uuid $uid$;
CREATE TABLE public.app_state(id text PRIMARY KEY,data jsonb NOT NULL,updated_at timestamptz NOT NULL);
CREATE TABLE public.app_state_section_revisions(section_key text PRIMARY KEY,updated_at timestamptz NOT NULL);
ALTER TABLE public.app_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_state_section_revisions ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.app_state TO authenticated;
GRANT SELECT ON public.app_state_section_revisions TO authenticated;
CREATE POLICY legacy_read ON public.app_state FOR SELECT TO authenticated USING(true);
CREATE POLICY legacy_revision ON public.app_state_section_revisions FOR SELECT TO authenticated USING(true);
INSERT INTO public.app_state VALUES('main','{"orders":[{"id":"old"}],"productionClosedDates":["2026-12-06"],"customerCatalog":[{"id":"c","name":"Caramelo","category":"Golosinas","image":"synthetic-large"},{"id":"p","name":"Mate","category":"Carameleras","image":"synthetic-large"}],"stockMin":{}}',now()),('order_a','{"collection":"orders","item":{"id":"a","qty":3,"notes":"Solicitud DEMO"}}',now()),('movement_m','{"collection":"movements","item":{"id":"m","qty":1}}',now());
INSERT INTO public.app_state_section_revisions VALUES('orders',now()),('movements',now());
CREATE OR REPLACE FUNCTION public.get_v2_sections(p_keys text[])
 RETURNS TABLE(data jsonb, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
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
  from public.app_state a where a.id='main' limit 1;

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
    from public.app_state s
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
REVOKE ALL ON FUNCTION public.get_v2_sections(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_v2_sections(text[]) TO authenticated;
CREATE TEMP TABLE initial_state AS SELECT * FROM public.app_state;
\ir supabase-navigation-rpc-candidate.sql
SET ROLE anon;
DO $test$ BEGIN
 BEGIN PERFORM public.get_web_request_preflight_lab(); RAISE EXCEPTION 'anon accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'PASS 1: anon cannot call installed preflight';
END $test$;
RESET ROLE;
SET ROLE authenticated;
DO $test$ BEGIN
 PERFORM set_config('lab.claim_sub','11111111-1111-1111-1111-111111111111',false);
 BEGIN PERFORM public.get_web_request_preflight_lab(); RAISE EXCEPTION 'empty roster accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.get_v2_sections_delta_lab(ARRAY['orders'],'{}'); RAISE EXCEPTION 'empty roster accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'PASS 2: freshly installed candidate stays disabled until enrollment';
END $test$;
RESET ROLE;
INSERT INTO polifan_pilot_private.allowed_admins VALUES('11111111-1111-1111-1111-111111111111');
SET ROLE authenticated;
DO $test$
DECLARE a jsonb;b jsonb;preflight jsonb;
BEGIN
 preflight:=public.get_web_request_preflight_lab();
 IF preflight->'orders' IS DISTINCT FROM '[{"id":"a","qty":3,"notes":"Solicitud DEMO"}]'::jsonb OR preflight->'productionClosedDates' IS DISTINCT FROM '["2026-12-06"]'::jsonb THEN RAISE EXCEPTION 'incorrect orders/dates'; END IF;
 IF preflight->'customerCatalog' IS DISTINCT FROM '[{"id":"c","name":"Caramelo","category":"Golosinas"},{"id":"p","name":"Mate","category":"Carameleras"}]'::jsonb THEN RAISE EXCEPTION 'incorrect slim catalog'; END IF;
 RAISE NOTICE 'PASS 3: exact installed preflight reads durable orders, dates and category without images';
 a:=public.get_v2_sections_delta_lab(ARRAY['orders','movements'],'{}');
 b:=public.get_v2_sections_delta_lab(ARRAY['orders','movements'],a->'tokens');
 IF b->'data' IS DISTINCT FROM '{}'::jsonb THEN RAISE EXCEPTION 'repeat data'; END IF;
 RAISE NOTICE 'PASS 4: exact installed navigation avoids repeated payload';
 PERFORM set_config('lab.claim_sub','22222222-2222-2222-2222-222222222222',false);
 BEGIN PERFORM public.get_web_request_preflight_lab(); RAISE EXCEPTION 'unapproved accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'PASS 5: a different authenticated user cannot call preflight';
END $test$;
RESET ROLE;
DELETE FROM polifan_pilot_private.allowed_admins;
SET ROLE authenticated;
DO $test$ BEGIN
 PERFORM set_config('lab.claim_sub','11111111-1111-1111-1111-111111111111',false);
 BEGIN PERFORM public.get_web_request_preflight_lab(); RAISE EXCEPTION 'revoked accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'PASS 6: emergency deactivation revokes preflight without touching app';
END $test$;
RESET ROLE;
DROP FUNCTION public.get_web_request_preflight_lab();
DROP FUNCTION public.get_v2_sections_delta_lab(text[],jsonb);
DROP TABLE polifan_pilot_private.allowed_admins;
DROP SCHEMA polifan_pilot_private;
DO $test$ BEGIN
 IF EXISTS(SELECT * FROM public.app_state EXCEPT SELECT * FROM initial_state) OR EXISTS(SELECT * FROM initial_state EXCEPT SELECT * FROM public.app_state) THEN RAISE EXCEPTION 'production-shaped state changed'; END IF;
 IF to_regprocedure('public.get_v2_sections(text[])') IS NULL OR to_regnamespace('polifan_pilot_private') IS NOT NULL THEN RAISE EXCEPTION 'rollback not clean'; END IF;
 RAISE NOTICE 'PASS 7: rollback leaves original reader and all existing records intact';
END $test$;
