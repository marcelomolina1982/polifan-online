-- Synthetic PostgreSQL 17 test only. Never run against production.
BEGIN;
CREATE SCHEMA membership_lab;
CREATE TABLE membership_lab.state(id text PRIMARY KEY,data jsonb NOT NULL,rev bigint NOT NULL);
CREATE TABLE membership_lab.images(id text PRIMARY KEY,image text NOT NULL,hash text GENERATED ALWAYS AS (encode(sha256(image::bytea),'hex')) STORED);
CREATE TABLE membership_lab.active(id text PRIMARY KEY,payload jsonb NOT NULL);
CREATE TABLE membership_lab.archive(id text PRIMARY KEY,payload jsonb NOT NULL,removed_rev bigint NOT NULL);
INSERT INTO membership_lab.images(id,image) SELECT g::text,'data:image/jpeg;base64,'||encode(convert_to('demo '||g,'UTF8'),'base64') FROM generate_series(1,168) g;
INSERT INTO membership_lab.state SELECT 'main',jsonb_build_object('customerCatalog',jsonb_agg(jsonb_build_object('id',id,'name','Product '||id,'active',true) ORDER BY id::int),'orders','[{"id":"protected"}]'::jsonb,'movements','[{"id":"stock"}]'::jsonb),1 FROM membership_lab.images;
INSERT INTO membership_lab.active SELECT e->>'id',e FROM membership_lab.state CROSS JOIN LATERAL jsonb_array_elements(data->'customerCatalog') e;
CREATE TEMP TABLE baseline_images AS SELECT * FROM membership_lab.images;
CREATE TEMP TABLE baseline_state AS SELECT * FROM membership_lab.state;
CREATE FUNCTION membership_lab.change_product(expected bigint,action text,pid text,item jsonb DEFAULT NULL,new_image text DEFAULT NULL) RETURNS bigint
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE s membership_lab.state%ROWTYPE; saved jsonb; catalog jsonb; next_rev bigint;
BEGIN
 SELECT * INTO s FROM membership_lab.state WHERE id='main' FOR UPDATE;
 IF expected IS DISTINCT FROM s.rev THEN RAISE EXCEPTION 'stale revision'; END IF;
 IF pid IS NULL OR pid !~ '^[A-Za-z0-9_-]{1,160}$' THEN RAISE EXCEPTION 'invalid id'; END IF;
 next_rev:=s.rev+1;
 catalog:=s.data->'customerCatalog';
 SELECT payload INTO saved FROM membership_lab.active WHERE id=pid;
 IF action='create' THEN
  IF saved IS NOT NULL OR EXISTS(SELECT 1 FROM membership_lab.images WHERE id=pid) OR EXISTS(SELECT 1 FROM membership_lab.archive WHERE id=pid) THEN RAISE EXCEPTION 'id already used'; END IF;
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR item->>'id' IS DISTINCT FROM pid OR nullif(item->>'name','') IS NULL THEN RAISE EXCEPTION 'invalid product'; END IF;
  IF new_image IS NULL OR new_image !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$' THEN RAISE EXCEPTION 'invalid image'; END IF;
  PERFORM decode(split_part(new_image,',',2),'base64');
  saved:=item-'image'-'imageData'-'photo';
  INSERT INTO membership_lab.images(id,image) VALUES(pid,new_image);
  INSERT INTO membership_lab.active VALUES(pid,saved);
  catalog:=catalog||jsonb_build_array(saved);
 ELSIF action='disable' OR action='enable' THEN
  IF saved IS NULL THEN RAISE EXCEPTION 'not found'; END IF;
  saved:=jsonb_set(saved,'{active}',to_jsonb(action='enable'));
  UPDATE membership_lab.active SET payload=saved WHERE id=pid;
  SELECT jsonb_agg(CASE WHEN e.item->>'id'=pid THEN saved ELSE e.item END ORDER BY e.n) INTO catalog FROM jsonb_array_elements(catalog) WITH ORDINALITY e(item,n);
 ELSIF action='remove' THEN
  IF saved IS NULL THEN RAISE EXCEPTION 'not found'; END IF;
  INSERT INTO membership_lab.archive VALUES(pid,saved,next_rev);
  DELETE FROM membership_lab.active WHERE id=pid;
  SELECT coalesce(jsonb_agg(e.item ORDER BY e.n) FILTER(WHERE e.item->>'id'<>pid),'[]'::jsonb) INTO catalog FROM jsonb_array_elements(catalog) WITH ORDINALITY e(item,n);
 ELSIF action='restore' THEN
  IF saved IS NOT NULL THEN RAISE EXCEPTION 'already active'; END IF;
  SELECT payload INTO saved FROM membership_lab.archive WHERE id=pid;
  IF saved IS NULL OR NOT EXISTS(SELECT 1 FROM membership_lab.images WHERE id=pid) THEN RAISE EXCEPTION 'restore incomplete'; END IF;
  INSERT INTO membership_lab.active VALUES(pid,saved);
  DELETE FROM membership_lab.archive WHERE id=pid;
  catalog:=catalog||jsonb_build_array(saved);
 ELSE RAISE EXCEPTION 'unsupported action';
 END IF;
 UPDATE membership_lab.state SET data=jsonb_set(s.data,'{customerCatalog}',catalog),rev=next_rev WHERE id='main';
 RETURN next_rev;
END $$;
CREATE FUNCTION membership_lab.public_image(pid text) RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT i.image FROM membership_lab.images i JOIN membership_lab.active a USING(id) WHERE i.id=pid AND coalesce((a.payload->>'active')::boolean,true)
$$;
DO $$
DECLARE original text; h text; n bigint; before jsonb; image_data text:='data:image/webp;base64,YQ==';
BEGIN
 SELECT image,hash INTO original,h FROM membership_lab.images WHERE id='1';
 PERFORM membership_lab.change_product(1,'create','new','{"id":"new","name":"New demo","active":true}',image_data);
 IF (SELECT count(*) FROM membership_lab.active)<>169 OR membership_lab.public_image('new') IS DISTINCT FROM image_data THEN RAISE EXCEPTION 'new product failed'; END IF;
 RAISE NOTICE 'PASS 1: create metadata and independent image atomically';
 BEGIN PERFORM membership_lab.change_product(2,'create','bad','{"id":"bad","name":"Bad"}','invalid'); RAISE EXCEPTION 'accepted bad'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'invalid image' THEN RAISE; END IF; END;
 IF EXISTS(SELECT 1 FROM membership_lab.active WHERE id='bad') OR EXISTS(SELECT 1 FROM membership_lab.images WHERE id='bad') THEN RAISE EXCEPTION 'partial create'; END IF;
 RAISE NOTICE 'PASS 2: invalid image leaves no partial product';
 PERFORM membership_lab.change_product(2,'disable','1');
 IF membership_lab.public_image('1') IS NOT NULL OR (SELECT image FROM membership_lab.images WHERE id='1') IS DISTINCT FROM original THEN RAISE EXCEPTION 'disable failed'; END IF;
 RAISE NOTICE 'PASS 3: disable hides product image without deleting it';
 PERFORM membership_lab.change_product(3,'enable','1');
 IF membership_lab.public_image('1') IS DISTINCT FROM original THEN RAISE EXCEPTION 'enable failed'; END IF;
 RAISE NOTICE 'PASS 4: reenable restores same image';
 PERFORM membership_lab.change_product(4,'remove','1');
 IF EXISTS(SELECT 1 FROM membership_lab.active WHERE id='1') OR membership_lab.public_image('1') IS NOT NULL OR (SELECT hash FROM membership_lab.images WHERE id='1') IS DISTINCT FROM h THEN RAISE EXCEPTION 'remove failed'; END IF;
 RAISE NOTICE 'PASS 5: remove archives metadata and retains original image';
 BEGIN PERFORM membership_lab.change_product(5,'create','1','{"id":"1","name":"Duplicate"}',image_data); RAISE EXCEPTION 'accepted reuse'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'id already used' THEN RAISE; END IF; END;
 RAISE NOTICE 'PASS 6: archived ID cannot be reused';
 BEGIN PERFORM membership_lab.change_product(4,'restore','1'); RAISE EXCEPTION 'accepted stale'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'stale revision' THEN RAISE; END IF; END;
 RAISE NOTICE 'PASS 7: outdated computer cannot restore stale state';
 PERFORM membership_lab.change_product(5,'restore','1');
 IF membership_lab.public_image('1') IS DISTINCT FROM original OR EXISTS(SELECT 1 FROM membership_lab.archive WHERE id='1') THEN RAISE EXCEPTION 'restore failed'; END IF;
 RAISE NOTICE 'PASS 8: restore returns original metadata and image';
 IF EXISTS(SELECT 1 FROM baseline_images b LEFT JOIN membership_lab.images i USING(id) WHERE i.hash IS DISTINCT FROM b.hash OR i.image IS DISTINCT FROM b.image) THEN RAISE EXCEPTION 'originals changed'; END IF;
 RAISE NOTICE 'PASS 9: all 168 original image contents unchanged';
 IF (SELECT data-'customerCatalog' FROM membership_lab.state) IS DISTINCT FROM (SELECT data-'customerCatalog' FROM baseline_state) THEN RAISE EXCEPTION 'protected sections changed'; END IF;
 RAISE NOTICE 'PASS 10: orders and stock remain unchanged';
 IF (SELECT count(*) FROM membership_lab.active)<>169 OR (SELECT jsonb_array_length(data->'customerCatalog') FROM membership_lab.state)<>169 THEN RAISE EXCEPTION 'membership count'; END IF;
 IF EXISTS(SELECT 1 FROM membership_lab.state CROSS JOIN LATERAL jsonb_array_elements(data->'customerCatalog') e WHERE e?'image' OR e?'imageData' OR e?'photo') THEN RAISE EXCEPTION 'embedded image'; END IF;
 RAISE NOTICE 'PASS 11: compact state and active catalog remain aligned';
END $$;
ROLLBACK;
SELECT to_regnamespace('membership_lab') IS NULL AS rollback_clean;
