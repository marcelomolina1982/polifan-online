-- EXPERIMENT ONLY: run against disposable PostgreSQL, never production.
-- No real data, credentials, permissions or Supabase deployment.
BEGIN;
CREATE SCHEMA cache_lab;
CREATE TABLE cache_lab.catalog_product_images (
 product_id text PRIMARY KEY, image text NOT NULL, updated_at timestamptz NOT NULL
);
CREATE TABLE cache_lab.public_catalog_items (
 id text PRIMARY KEY, name text NOT NULL, price integer NOT NULL, updated_at timestamptz NOT NULL
);
INSERT INTO cache_lab.catalog_product_images VALUES
 ('a','data:image/png;base64,YQ==','2026-12-03 12:00:00+00'),
 ('b','data:image/png;base64,Yg==','2026-12-03 12:00:00+00');
INSERT INTO cache_lab.public_catalog_items VALUES
 ('a','Demo A',6000,now()),('b','Demo B',6000,now());
CREATE TEMP TABLE original_images AS SELECT * FROM cache_lab.catalog_product_images;
ALTER TABLE cache_lab.catalog_product_images ADD COLUMN content_hash text;
-- Instrument only in the lab to count actual hash computations.
CREATE TEMP TABLE hash_calls (product_id text);
CREATE FUNCTION cache_lab.set_image_hash() RETURNS trigger
 LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
 IF TG_OP = 'UPDATE' THEN
   IF NEW.image IS NOT DISTINCT FROM OLD.image AND OLD.content_hash ~ '^[0-9a-f]{64}$' THEN
     NEW.content_hash := OLD.content_hash;
     RETURN NEW;
   END IF;
 END IF;
 INSERT INTO pg_temp.hash_calls VALUES (NEW.product_id);
 NEW.content_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(NEW.image,'UTF8')),'hex');
 RETURN NEW;
END
$$;
CREATE TRIGGER zz_set_image_hash BEFORE INSERT OR UPDATE OF image,content_hash
 ON cache_lab.catalog_product_images FOR EACH ROW EXECUTE FUNCTION cache_lab.set_image_hash();
-- Backfill only rows not yet initialized.
UPDATE cache_lab.catalog_product_images SET content_hash=NULL WHERE content_hash IS NULL;
ALTER TABLE cache_lab.catalog_product_images ALTER COLUMN content_hash SET NOT NULL;
ALTER TABLE cache_lab.catalog_product_images ADD CONSTRAINT hash_format CHECK(content_hash ~ '^[0-9a-f]{64}$');
CREATE VIEW cache_lab.catalog_versions AS SELECT p.id,p.name,p.price,'h-'||i.content_hash AS version
 FROM cache_lab.public_catalog_items p LEFT JOIN cache_lab.catalog_product_images i ON i.product_id=p.id;
DO $$
DECLARE v0 text; v1 text; n integer;
BEGIN
 IF (SELECT count(*) FROM hash_calls) <> 2 THEN RAISE EXCEPTION 'backfill must hash exactly twice'; END IF;
 IF EXISTS (SELECT 1 FROM original_images o JOIN cache_lab.catalog_product_images i USING(product_id)
 WHERE (o.image,o.updated_at) IS DISTINCT FROM (i.image,i.updated_at)) THEN RAISE EXCEPTION 'backfill changed image or timestamp'; END IF;
 RAISE NOTICE 'PASS 1: backfill retains content and timestamps';
 SELECT version INTO v0 FROM cache_lab.catalog_versions WHERE id='a';
 UPDATE cache_lab.public_catalog_items SET price=7000,updated_at=now() WHERE id='a';
 IF (SELECT version FROM cache_lab.catalog_versions WHERE id='a') IS DISTINCT FROM v0 OR (SELECT count(*) FROM hash_calls)<>2 THEN RAISE EXCEPTION 'price changed cache'; END IF;
 RAISE NOTICE 'PASS 2: price update does not hash';
 FOR n IN 1..50 LOOP PERFORM version FROM cache_lab.catalog_versions; END LOOP;
 IF (SELECT count(*) FROM hash_calls)<>2 THEN RAISE EXCEPTION 'read recomputed hashes'; END IF;
 RAISE NOTICE 'PASS 3: 50 catalog reads do not hash';
 UPDATE cache_lab.catalog_product_images SET updated_at=now() WHERE product_id='a';
 IF (SELECT count(*) FROM hash_calls)<>2 THEN RAISE EXCEPTION 'timestamp recomputed hash'; END IF;
 RAISE NOTICE 'PASS 4: timestamp-only update does not hash';
 UPDATE cache_lab.catalog_product_images SET image=image,content_hash=repeat('0',64) WHERE product_id='a';
 IF (SELECT version FROM cache_lab.catalog_versions WHERE id='a') IS DISTINCT FROM v0 OR (SELECT count(*) FROM hash_calls)<>2 THEN RAISE EXCEPTION 'forged hash accepted'; END IF;
 RAISE NOTICE 'PASS 5: identical image and forged hash preserve original';
 UPDATE cache_lab.catalog_product_images SET image='data:image/png;base64,Yw==' WHERE product_id='a';
 SELECT version INTO v1 FROM cache_lab.catalog_versions WHERE id='a';
 IF v1=v0 OR (SELECT count(*) FROM hash_calls)<>3 THEN RAISE EXCEPTION 'replacement not hashed exactly once'; END IF;
 RAISE NOTICE 'PASS 6: new image changes version without changing timestamp';
 INSERT INTO cache_lab.catalog_product_images VALUES ('a','data:image/png;base64,ZA==',now(),NULL)
 ON CONFLICT(product_id) DO UPDATE SET image=excluded.image,updated_at=excluded.updated_at
 WHERE cache_lab.catalog_product_images.image IS DISTINCT FROM excluded.image;
 IF (SELECT version FROM cache_lab.catalog_versions WHERE id='a') IS NOT DISTINCT FROM v1 THEN RAISE EXCEPTION 'upsert stale hash'; END IF;
 RAISE NOTICE 'PASS 7: existing upsert updates version';
 INSERT INTO cache_lab.catalog_product_images VALUES ('c','data:image/png;base64,ZQ==',now(),repeat('0',64));
 IF (SELECT content_hash FROM cache_lab.catalog_product_images WHERE product_id='c') IS DISTINCT FROM
 pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to('data:image/png;base64,ZQ==','UTF8')),'hex') THEN RAISE EXCEPTION 'insert hash invalid'; END IF;
 RAISE NOTICE 'PASS 8: new row hashes actual content';
 IF EXISTS (SELECT 1 FROM cache_lab.catalog_product_images WHERE content_hash IS DISTINCT FROM
 pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(image,'UTF8')),'hex')) THEN RAISE EXCEPTION 'stored hash mismatch'; END IF;
 RAISE NOTICE 'PASS 9: all stored hashes match actual content';
 INSERT INTO cache_lab.public_catalog_items VALUES ('missing','Demo without image',1,now());
 IF (SELECT count(*) FROM cache_lab.catalog_versions)<>3 THEN RAISE EXCEPTION 'catalog product lost'; END IF;
 RAISE NOTICE 'PASS 10: missing image does not hide product';
END $$;
ROLLBACK;
SELECT to_regnamespace('cache_lab') IS NULL AS rollback_clean;
