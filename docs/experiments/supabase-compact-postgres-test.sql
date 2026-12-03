-- Disposable PostgreSQL 17 experiment, synthetic data only. NOT a migration.
BEGIN;
CREATE SCHEMA compact_lab;
CREATE TABLE compact_lab.main(id text PRIMARY KEY,data jsonb NOT NULL,rev bigint NOT NULL,enabled boolean NOT NULL);
CREATE TABLE compact_lab.images(id text PRIMARY KEY,image text NOT NULL);
CREATE TABLE compact_lab.public_items(id text PRIMARY KEY,payload jsonb NOT NULL);
INSERT INTO compact_lab.images SELECT g::text,'data:image/jpeg;base64,'||encode(convert_to('synthetic image '||g,'UTF8'),'base64') FROM generate_series(1,168) g;
INSERT INTO compact_lab.main
SELECT 'main',jsonb_build_object('customerCatalog',jsonb_agg(
 jsonb_build_object('id',id,'name','demo '||id,'price',6000) ||
 CASE WHEN id::int<=36 THEN jsonb_build_object('image',image) ELSE '{}'::jsonb END ORDER BY id::int),
 'orders','[{"id":"protected-order","trackingToken":"synthetic"}]'::jsonb,
 'movements','[{"id":"protected-stock"}]'::jsonb,
 'svgLibrary','[{"id":"protected-svg"}]'::jsonb,
 'cutBatches','[{"id":"protected-batch"}]'::jsonb),1,false FROM compact_lab.images;
CREATE TEMP TABLE original AS SELECT * FROM compact_lab.main;
CREATE TEMP TABLE original_images AS SELECT * FROM compact_lab.images;
-- Compaction refuses any missing/mismatched image, and never alters unrelated data.
CREATE FUNCTION compact_lab.compact(expected bigint) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE s compact_lab.main%ROWTYPE; items jsonb;
BEGIN
 SELECT * INTO s FROM compact_lab.main WHERE id='main' FOR UPDATE;
 IF s.rev<>expected THEN RAISE EXCEPTION 'stale revision'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(s.data->'customerCatalog') e LEFT JOIN compact_lab.images i ON i.id=e->>'id'
 WHERE i.id IS NULL OR (coalesce(e->>'image','')<>'' AND e->>'image' IS DISTINCT FROM i.image))
 THEN RAISE EXCEPTION 'image not verified'; END IF;
 SELECT jsonb_agg(e.item-'image' ORDER BY e.n) INTO items FROM jsonb_array_elements(s.data->'customerCatalog') WITH ORDINALITY e(item,n);
 UPDATE compact_lab.main SET data=jsonb_set(s.data,'{customerCatalog}',items),rev=s.rev+1,enabled=true WHERE id='main';
 INSERT INTO compact_lab.public_items SELECT e->>'id',e FROM jsonb_array_elements(items) e ON CONFLICT(id) DO UPDATE SET payload=excluded.payload;
END $$;
-- Compatibility reader only: metadata is compact; individual images remain authoritative.
CREATE FUNCTION compact_lab.read_image(pid text) RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT i.image FROM compact_lab.images i JOIN compact_lab.public_items p ON p.id=i.id WHERE i.id=pid
$$;
-- Old clients cannot write a stale full catalog. Missing image fields are never
-- interpreted as deletion; only an explicit image mutation can change image bytes.
CREATE FUNCTION compact_lab.save_catalog(expected bigint,items jsonb,modern boolean) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE s compact_lab.main%ROWTYPE; clean jsonb;
BEGIN
 SELECT * INTO s FROM compact_lab.main WHERE id='main' FOR UPDATE;
 IF s.rev<>expected THEN RAISE EXCEPTION 'stale revision'; END IF;
 IF NOT modern OR NOT s.enabled THEN RAISE EXCEPTION 'client not compatible'; END IF;
 IF jsonb_typeof(items) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'invalid catalog'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(items) e WHERE nullif(e->>'id','') IS NULL)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(items) e GROUP BY e->>'id' HAVING count(*)>1) THEN RAISE EXCEPTION 'invalid IDs'; END IF;
 -- This experiment intentionally excludes additions/deletions; test them separately.
 IF (SELECT array_agg(e->>'id' ORDER BY e->>'id') FROM jsonb_array_elements(items) e)
 IS DISTINCT FROM (SELECT array_agg(e->>'id' ORDER BY e->>'id') FROM jsonb_array_elements(s.data->'customerCatalog') e)
 THEN RAISE EXCEPTION 'catalog membership change not supported'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(items) e LEFT JOIN compact_lab.images i ON i.id=e->>'id'
 WHERE i.id IS NULL OR (coalesce(e->>'image','')<>'' AND e->>'image' IS DISTINCT FROM i.image))
 THEN RAISE EXCEPTION 'explicit image edit required'; END IF;
 SELECT jsonb_agg(e.item-'image' ORDER BY e.n) INTO clean FROM jsonb_array_elements(items) WITH ORDINALITY e(item,n);
 UPDATE compact_lab.main SET data=jsonb_set(s.data,'{customerCatalog}',clean),rev=s.rev+1 WHERE id='main';
 INSERT INTO compact_lab.public_items SELECT e->>'id',e FROM jsonb_array_elements(clean) e ON CONFLICT(id) DO UPDATE SET payload=excluded.payload;
END $$;
CREATE FUNCTION compact_lab.replace_image(expected bigint,pid text,expected_image text,new_image text) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE s compact_lab.main%ROWTYPE;
BEGIN
 SELECT * INTO s FROM compact_lab.main WHERE id='main' FOR UPDATE;
 IF s.rev<>expected THEN RAISE EXCEPTION 'stale revision'; END IF;
 IF NOT s.enabled OR new_image IS NULL OR new_image !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$' THEN RAISE EXCEPTION 'invalid image'; END IF;
 UPDATE compact_lab.images SET image=new_image WHERE id=pid AND image=expected_image;
 IF NOT FOUND THEN RAISE EXCEPTION 'image conflict'; END IF;
 UPDATE compact_lab.main SET rev=s.rev+1 WHERE id='main';
END $$;
DO $$
DECLARE old_doc jsonb; clean jsonb; before_image text; new_image text:='data:image/jpeg;base64,YQ==';
BEGIN
 SELECT data INTO old_doc FROM original;
 -- Deliberately create a mismatch, prove no compacted state is committed, restore fixture.
 UPDATE compact_lab.images SET image=new_image WHERE id='1';
 BEGIN PERFORM compact_lab.compact(1); RAISE EXCEPTION 'accepted mismatch';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'image not verified' THEN RAISE; END IF; END;
 IF (SELECT data FROM compact_lab.main WHERE id='main')<>old_doc THEN RAISE EXCEPTION 'partial mutation'; END IF;
 UPDATE compact_lab.images i SET image=o.image FROM original_images o WHERE i.id=o.id AND i.id='1';
 RAISE NOTICE 'PASS 1: mismatch blocks compaction without touching main';
 PERFORM compact_lab.compact(1);
 SELECT data INTO clean FROM compact_lab.main WHERE id='main';
 IF jsonb_array_length(clean->'customerCatalog')<>168 OR EXISTS(SELECT 1 FROM jsonb_array_elements(clean->'customerCatalog') e WHERE e?'image') THEN RAISE EXCEPTION 'compaction invalid'; END IF;
 IF clean-'customerCatalog'<>old_doc-'customerCatalog' THEN RAISE EXCEPTION 'protected data changed'; END IF;
 RAISE NOTICE 'PASS 2: all 168 products and protected sections conserved';
 IF EXISTS(SELECT 1 FROM original_images o WHERE compact_lab.read_image(o.id) IS DISTINCT FROM o.image) THEN RAISE EXCEPTION 'image recovery'; END IF;
 RAISE NOTICE 'PASS 3: all 168 images remain byte-identical through public reader';
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(old_doc->'customerCatalog') WITH ORDINALITY a(item,n)
 JOIN jsonb_array_elements(clean->'customerCatalog') WITH ORDINALITY b(item,n) USING(n) WHERE a.item-'image' IS DISTINCT FROM b.item) THEN RAISE EXCEPTION 'metadata or ordering'; END IF;
 RAISE NOTICE 'PASS 4: metadata and catalog order unchanged';
 BEGIN PERFORM compact_lab.save_catalog(1,old_doc->'customerCatalog',true); RAISE EXCEPTION 'accepted stale';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'stale revision' THEN RAISE; END IF; END;
 BEGIN PERFORM compact_lab.save_catalog(2,old_doc->'customerCatalog',false); RAISE EXCEPTION 'accepted legacy';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'client not compatible' THEN RAISE; END IF; END;
 RAISE NOTICE 'PASS 5: stale and incompatible catalog writers rejected';
 PERFORM compact_lab.save_catalog(2,jsonb_set(clean->'customerCatalog','{0,price}','7000'),true);
 IF EXISTS(SELECT 1 FROM original_images o WHERE compact_lab.read_image(o.id) IS DISTINCT FROM o.image) THEN RAISE EXCEPTION 'price overwrote images'; END IF;
 IF (SELECT payload->>'price' FROM compact_lab.public_items WHERE id='1')<>'7000' THEN RAISE EXCEPTION 'price not public'; END IF;
 RAISE NOTICE 'PASS 6: price edit preserves every original image';
 SELECT image INTO before_image FROM compact_lab.images WHERE id='1';
 PERFORM compact_lab.replace_image(3,'1',before_image,new_image);
 IF compact_lab.read_image('1')<>new_image THEN RAISE EXCEPTION 'new image not public'; END IF;
 IF EXISTS(SELECT 1 FROM original_images o WHERE o.id<>'1' AND compact_lab.read_image(o.id) IS DISTINCT FROM o.image) THEN RAISE EXCEPTION 'other image changed'; END IF;
 RAISE NOTICE 'PASS 7: explicit image replacement updates only target';
 BEGIN PERFORM compact_lab.replace_image(4,'1',before_image,'data:image/jpeg;base64,Yg=='); RAISE EXCEPTION 'accepted old image';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'image conflict' THEN RAISE; END IF; END;
 BEGIN PERFORM compact_lab.save_catalog(4,old_doc->'customerCatalog',true); RAISE EXCEPTION 'accepted old image in full save';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'explicit image edit required' THEN RAISE; END IF; END;
 IF compact_lab.read_image('1')<>new_image THEN RAISE EXCEPTION 'old image restored'; END IF;
 RAISE NOTICE 'PASS 8: stale image bytes cannot overwrite replacement';
 IF (SELECT data-'customerCatalog' FROM compact_lab.main WHERE id='main')<>old_doc-'customerCatalog' THEN RAISE EXCEPTION 'protected data changed later'; END IF;
 RAISE NOTICE 'PASS 9: orders, stock, SVG and batches unchanged throughout';
END $$;
ROLLBACK;
SELECT to_regnamespace('compact_lab') IS NULL AS rollback_clean;
