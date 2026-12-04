\set ON_ERROR_STOP on
BEGIN;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE TABLE public.catalog_product_images(product_id text PRIMARY KEY,image text NOT NULL);
CREATE TABLE public.public_catalog_items(id text PRIMARY KEY,payload jsonb NOT NULL);
INSERT INTO public.catalog_product_images VALUES('demo','data:image/jpeg;base64,b3JpZw==');
INSERT INTO public.public_catalog_items VALUES('demo','{}');
GRANT SELECT ON public.catalog_product_images,public.public_catalog_items TO service_role;
\ir catalog-variant-install-candidate.sql
SELECT polifan_variant_private.publish_variant('demo',480,encode(sha256(convert_to(image,'UTF8')),'hex'),decode('52494646080000005745425041424344','hex'),480,360) FROM public.catalog_product_images;
DO $test$
BEGIN
 IF has_schema_privilege('anon','polifan_variant_private','USAGE') OR has_schema_privilege('authenticated','polifan_variant_private','USAGE') THEN RAISE EXCEPTION 'private schema exposed'; END IF;
 IF has_function_privilege('anon','public.catalog_variant_manifest_lab()','EXECUTE') OR has_function_privilege('authenticated','public.catalog_variant_body_lab(text,integer,text)','EXECUTE') THEN RAISE EXCEPTION 'direct RPC exposure'; END IF;
 IF has_function_privilege('service_role','polifan_variant_private.publish_variant(text,integer,text,bytea,integer,integer)','EXECUTE') OR has_table_privilege('service_role','polifan_variant_private.variants','INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'reader can mutate variants'; END IF;
 RAISE NOTICE 'PASS: exact candidate grants no public or reader mutation access';
END $test$;
SET LOCAL ROLE service_role;
DO $test$
DECLARE v text; b text;
BEGIN
 SELECT version INTO v FROM public.catalog_variant_manifest_lab() WHERE product_id='demo' AND max_side=480;
 IF v IS NULL THEN RAISE EXCEPTION 'no manifest'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.catalog_variant_meta_lab('demo',480,v) WHERE bytes=16) THEN RAISE EXCEPTION 'metadata mismatch'; END IF;
 SELECT body_base64 INTO b FROM public.catalog_variant_body_lab('demo',480,v);
 IF b IS NULL OR decode(b,'base64')<>decode('52494646080000005745425041424344','hex') THEN RAISE EXCEPTION 'body mismatch'; END IF;
 RAISE NOTICE 'PASS: service role can retrieve manifest, metadata and bytes';
END $test$;
RESET ROLE;
UPDATE public.catalog_product_images SET image='data:image/jpeg;base64,bmV3' WHERE product_id='demo';
SET LOCAL ROLE service_role;
DO $test$
BEGIN
 IF EXISTS(SELECT 1 FROM public.catalog_variant_manifest_lab()) THEN RAISE EXCEPTION 'stale manifest'; END IF;
 RAISE NOTICE 'PASS: source changes invalidate manifest';
END $test$;
RESET ROLE;
ROLLBACK;
