-- Disposable fixtures. RIFF signatures below are synthetic; actual encoding tested separately.
BEGIN;
CREATE SCHEMA variant_lab;
CREATE TABLE variant_lab.catalog_product_images(product_id text PRIMARY KEY,image text NOT NULL,updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE variant_lab.public_catalog_items(id text PRIMARY KEY,payload jsonb NOT NULL);
CREATE TEMP TABLE original_snapshot AS SELECT 'a'::text id,'data:image/jpeg;base64,b3JpZ2luYWw='::text image;
INSERT INTO variant_lab.catalog_product_images(product_id,image) SELECT id,image FROM original_snapshot;
INSERT INTO variant_lab.public_catalog_items VALUES('a','{}');
\ir catalog-variant-storage-candidate.sql
\ir catalog-variant-http-candidate.sql
DO $test$
DECLARE h text; h2 text; v text; v2 text; b bytea:=decode('52494646080000005745425041424344','hex'); b2 bytea:=decode('52494646080000005745425045464748','hex');
BEGIN
 SELECT encode(sha256(convert_to(image,'UTF8')),'hex') INTO h FROM variant_lab.catalog_product_images WHERE product_id='a';
 IF NOT variant_lab.publish_variant('a',480,h,b,360,480) THEN RAISE EXCEPTION 'publish failed'; END IF;
 SELECT version INTO v FROM variant_lab.read_variant('a',480);
 IF v IS NULL OR v NOT LIKE 'h-'||h||'-%' THEN RAISE EXCEPTION 'bad version'; END IF;
 IF NOT EXISTS(SELECT 1 FROM variant_lab.variant_http_meta('a',480,v) m WHERE m.bytes=octet_length(b)) THEN RAISE EXCEPTION 'metadata wrong'; END IF;
 IF NOT EXISTS(SELECT 1 FROM variant_lab.variant_http_body('a',480,v) x WHERE decode(x.body_base64,'base64')=b) THEN RAISE EXCEPTION 'body wrong'; END IF;
 RAISE NOTICE 'PASS 1: current derivative is available with content version';
 IF EXISTS(SELECT 1 FROM variant_lab.read_variant('a',800)) THEN RAISE EXCEPTION 'incorrect size fallback'; END IF;
 IF NOT variant_lab.publish_variant('a',800,h,b2,600,800) THEN RAISE EXCEPTION '800 publish failed'; END IF;
 IF (SELECT count(*) FROM variant_lab.variants)<>2 THEN RAISE EXCEPTION 'size isolation failed'; END IF;
 RAISE NOTICE 'PASS 2: sizes are independent';
 IF (SELECT image FROM variant_lab.catalog_product_images WHERE product_id='a') IS DISTINCT FROM (SELECT image FROM original_snapshot) THEN RAISE EXCEPTION 'original changed'; END IF;
 RAISE NOTICE 'PASS 3: original preserved exactly';
 IF NOT variant_lab.publish_variant('a',480,h,b2,360,480) THEN RAISE EXCEPTION 'replace failed'; END IF;
 SELECT version INTO v2 FROM variant_lab.read_variant('a',480);
 IF v2=v THEN RAISE EXCEPTION 'derivative changed without new version'; END IF;
 RAISE NOTICE 'PASS 4: derivative change creates new version';
 UPDATE variant_lab.catalog_product_images SET image='data:image/jpeg;base64,bmV3' WHERE product_id='a';
 IF EXISTS(SELECT 1 FROM variant_lab.read_variant('a',480)) OR EXISTS(SELECT 1 FROM variant_lab.read_variant('a',800)) THEN RAISE EXCEPTION 'old derivative served'; END IF;
 IF variant_lab.publish_variant('a',480,h,b,360,480) THEN RAISE EXCEPTION 'old worker accepted'; END IF;
 IF EXISTS(SELECT 1 FROM variant_lab.variant_http_meta('a',480,v2)) OR EXISTS(SELECT 1 FROM variant_lab.variant_http_body('a',480,v2)) THEN RAISE EXCEPTION 'HTTP exposes old version'; END IF;
 RAISE NOTICE 'PASS 5: source replacement invalidates both variants even at identical timestamp';
 SELECT encode(sha256(convert_to(image,'UTF8')),'hex') INTO h2 FROM variant_lab.catalog_product_images WHERE product_id='a';
 IF NOT variant_lab.publish_variant('a',480,h2,b,360,480) THEN RAISE EXCEPTION 'new source publish failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM variant_lab.read_variant('a',480)) THEN RAISE EXCEPTION 'new variant unavailable'; END IF;
 UPDATE variant_lab.public_catalog_items SET payload='{"active":false}' WHERE id='a';
 IF EXISTS(SELECT 1 FROM variant_lab.read_variant('a',480)) THEN RAISE EXCEPTION 'disabled item visible'; END IF;
 UPDATE variant_lab.public_catalog_items SET payload='{"active":true}' WHERE id='a';
 IF NOT EXISTS(SELECT 1 FROM variant_lab.read_variant('a',480)) THEN RAISE EXCEPTION 'reactivation failed'; END IF;
 DELETE FROM variant_lab.public_catalog_items WHERE id='a';
 IF EXISTS(SELECT 1 FROM variant_lab.read_variant('a',480)) THEN RAISE EXCEPTION 'removed item visible'; END IF;
 RAISE NOTICE 'PASS 6: disable, enable and removal respect visibility';
 BEGIN PERFORM variant_lab.publish_variant('a',480,h2,b,481,480); RAISE EXCEPTION 'oversize accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM variant_lab.publish_variant('a',480,h2,decode('00112233','hex'),100,100); RAISE EXCEPTION 'invalid bytes accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 RAISE NOTICE 'PASS 7: invalid dimensions and container signatures rejected';
 IF variant_lab.publish_variant('missing',480,h,b,100,100) THEN RAISE EXCEPTION 'missing source accepted'; END IF;
 IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid='variant_lab.publish_variant(text,integer,text,bytea,integer,integer)'::regprocedure AND a.grantee=0 AND a.privilege_type='EXECUTE') THEN RAISE EXCEPTION 'public writer'; END IF;
 RAISE NOTICE 'PASS 8: missing originals and public writes rejected';
END $test$;
ROLLBACK;
