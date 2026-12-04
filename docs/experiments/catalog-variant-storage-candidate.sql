-- REVIEW ONLY. Isolated PostgreSQL experiment, not a production migration.
-- Source photos are immutable to this subsystem. Derivatives live separately.
CREATE TABLE variant_lab.variants (
 product_id text NOT NULL,
 max_side integer NOT NULL CHECK (max_side IN (480,800)),
 source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
 image_webp bytea NOT NULL CHECK (octet_length(image_webp) BETWEEN 16 AND 500000
  AND substring(image_webp from 1 for 4)=decode('52494646','hex')
  AND substring(image_webp from 9 for 4)=decode('57454250','hex')),
 variant_sha256 text GENERATED ALWAYS AS (encode(sha256(image_webp),'hex')) STORED,
 width integer NOT NULL CHECK(width>0),
 height integer NOT NULL CHECK(height>0),
 CHECK(greatest(width,height)<=max_side),
 PRIMARY KEY(product_id,max_side)
);
ALTER TABLE variant_lab.variants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON variant_lab.variants FROM PUBLIC;
-- A trusted batch writer must decode and verify the actual WebP pixels/dimensions first.
-- The source hash is the SHA-256 of the entire canonical data URL, not a timestamp.
CREATE FUNCTION variant_lab.publish_variant(p_id text,p_size integer,p_source text,p_bytes bytea,p_width integer,p_height integer) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $writer$
DECLARE current_hash text;
BEGIN
 SELECT encode(sha256(convert_to(image,'UTF8')),'hex') INTO current_hash
 FROM variant_lab.catalog_product_images WHERE product_id=p_id FOR SHARE;
 IF current_hash IS NULL OR p_source IS DISTINCT FROM current_hash THEN RETURN false; END IF;
 INSERT INTO variant_lab.variants(product_id,max_side,source_sha256,image_webp,width,height)
 VALUES(p_id,p_size,p_source,p_bytes,p_width,p_height)
 ON CONFLICT(product_id,max_side) DO UPDATE SET
 source_sha256=excluded.source_sha256,image_webp=excluded.image_webp,width=excluded.width,height=excluded.height;
 RETURN true;
END $writer$;
REVOKE ALL ON FUNCTION variant_lab.publish_variant(text,integer,text,bytea,integer,integer) FROM PUBLIC;
-- One statement / one snapshot. Never return stale derivatives after a source replacement.
-- Missing/stale derivative => no row; the future caller may fetch the original with no-store.
-- Only products still present in the public catalog may be served. Legacy missing active => visible.
CREATE FUNCTION variant_lab.read_variant(p_id text,p_size integer) RETURNS TABLE(image_webp bytea,version text,width integer,height integer)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $reader$
 SELECT v.image_webp,'h-'||v.source_sha256||'-'||v.variant_sha256,v.width,v.height
 FROM variant_lab.variants v
 JOIN variant_lab.catalog_product_images i ON i.product_id=v.product_id
 JOIN variant_lab.public_catalog_items p ON p.id=i.product_id
 WHERE v.product_id=p_id AND v.max_side=p_size AND coalesce(p.payload->>'active','true')<>'false'
 AND v.source_sha256=encode(sha256(convert_to(i.image,'UTF8')),'hex')
$reader$;
REVOKE ALL ON FUNCTION variant_lab.read_variant(text,integer) FROM PUBLIC;
