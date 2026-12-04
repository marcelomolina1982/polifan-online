-- CANDIDATE ONLY. DO NOT INSTALL WITHOUT CONTROLLED APPROVAL.
-- No alteration to existing catalog tables, triggers, functions or original images.
CREATE SCHEMA polifan_variant_private;
REVOKE ALL ON SCHEMA polifan_variant_private FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA polifan_variant_private TO service_role;
-- REVIEW ONLY. Isolated PostgreSQL experiment, not a production migration.
-- Source photos are immutable to this subsystem. Derivatives live separately.
CREATE TABLE polifan_variant_private.variants (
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
ALTER TABLE polifan_variant_private.variants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON polifan_variant_private.variants FROM PUBLIC;
-- A trusted batch writer must decode and verify the actual WebP pixels/dimensions first.
-- The source hash is the SHA-256 of the entire canonical data URL, not a timestamp.
CREATE FUNCTION polifan_variant_private.publish_variant(p_id text,p_size integer,p_source text,p_bytes bytea,p_width integer,p_height integer) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $writer$
DECLARE current_hash text;
BEGIN
 SELECT encode(sha256(convert_to(image,'UTF8')),'hex') INTO current_hash
 FROM public.catalog_product_images WHERE product_id=p_id FOR SHARE;
 IF current_hash IS NULL OR p_source IS DISTINCT FROM current_hash THEN RETURN false; END IF;
 INSERT INTO polifan_variant_private.variants(product_id,max_side,source_sha256,image_webp,width,height)
 VALUES(p_id,p_size,p_source,p_bytes,p_width,p_height)
 ON CONFLICT(product_id,max_side) DO UPDATE SET
 source_sha256=excluded.source_sha256,image_webp=excluded.image_webp,width=excluded.width,height=excluded.height;
 RETURN true;
END $writer$;
REVOKE ALL ON FUNCTION polifan_variant_private.publish_variant(text,integer,text,bytea,integer,integer) FROM PUBLIC;
-- One statement / one snapshot. Never return stale derivatives after a source replacement.
-- Missing/stale derivative => no row; the future caller may fetch the original with no-store.
-- Only products still present in the public catalog may be served. Legacy missing active => visible.
CREATE FUNCTION polifan_variant_private.read_variant(p_id text,p_size integer) RETURNS TABLE(image_webp bytea,version text,width integer,height integer)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $reader$
 SELECT v.image_webp,'h-'||v.source_sha256||'-'||v.variant_sha256,v.width,v.height
 FROM polifan_variant_private.variants v
 JOIN public.catalog_product_images i ON i.product_id=v.product_id
 JOIN public.public_catalog_items p ON p.id=i.product_id
 WHERE v.product_id=p_id AND v.max_side=p_size AND coalesce(p.payload->>'active','true')<>'false'
 AND v.source_sha256=encode(sha256(convert_to(i.image,'UTF8')),'hex')
$reader$;
REVOKE ALL ON FUNCTION polifan_variant_private.read_variant(text,integer) FROM PUBLIC;

-- REVIEW ONLY. Requires experimental variant storage candidate in the same schema.
-- Metadata never returns the image bytes. Body independently enforces requested version.
CREATE FUNCTION public.catalog_variant_meta_lab(p_id text,p_size integer,p_version text)
RETURNS TABLE(version text,bytes integer)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $meta$
 SELECT 'h-'||v.source_sha256||'-'||v.variant_sha256,octet_length(v.image_webp)
 FROM polifan_variant_private.variants v
 JOIN public.catalog_product_images i ON i.product_id=v.product_id
 JOIN public.public_catalog_items p ON p.id=i.product_id
 WHERE v.product_id=p_id AND v.max_side=p_size
 AND coalesce(p.payload->>'active','true')<>'false'
 AND v.source_sha256=encode(sha256(convert_to(i.image,'UTF8')),'hex')
 AND p_version='h-'||v.source_sha256||'-'||v.variant_sha256
$meta$;
REVOKE ALL ON FUNCTION public.catalog_variant_meta_lab(text,integer,text) FROM PUBLIC;
CREATE FUNCTION public.catalog_variant_body_lab(p_id text,p_size integer,p_version text)
RETURNS TABLE(version text,body_base64 text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $body$
 SELECT v.version,replace(encode(v.image_webp,'base64'),E'\n','')
 FROM polifan_variant_private.read_variant(p_id,p_size) v WHERE v.version=p_version
$body$;
REVOKE ALL ON FUNCTION public.catalog_variant_body_lab(text,integer,text) FROM PUBLIC;

-- REVIEW ONLY: no production execution. Metadata only; no photo bytes.
CREATE FUNCTION public.catalog_variant_manifest_lab()
RETURNS TABLE(product_id text,max_side integer,version text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $manifest$
 WITH source_versions AS MATERIALIZED (
  SELECT i.product_id,encode(sha256(convert_to(i.image,'UTF8')),'hex') source_sha256
  FROM public.catalog_product_images i
  JOIN public.public_catalog_items p ON p.id=i.product_id
  WHERE coalesce(p.payload->>'active','true')<>'false'
   AND EXISTS(SELECT 1 FROM polifan_variant_private.variants v WHERE v.product_id=i.product_id)
 )
 SELECT v.product_id,v.max_side,'h-'||v.source_sha256||'-'||v.variant_sha256
 FROM polifan_variant_private.variants v JOIN source_versions s
 ON s.product_id=v.product_id AND s.source_sha256=v.source_sha256
 ORDER BY v.product_id,v.max_side
$manifest$;
REVOKE ALL ON FUNCTION public.catalog_variant_manifest_lab() FROM PUBLIC;

REVOKE ALL ON polifan_variant_private.variants FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON polifan_variant_private.variants TO service_role;
REVOKE ALL ON FUNCTION polifan_variant_private.publish_variant(text,integer,text,bytea,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION polifan_variant_private.read_variant(text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION polifan_variant_private.read_variant(text,integer) TO service_role;
REVOKE ALL ON FUNCTION public.catalog_variant_meta_lab(text,integer,text),public.catalog_variant_body_lab(text,integer,text),public.catalog_variant_manifest_lab() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.catalog_variant_meta_lab(text,integer,text),public.catalog_variant_body_lab(text,integer,text),public.catalog_variant_manifest_lab() TO service_role;
