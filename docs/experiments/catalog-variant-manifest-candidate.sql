-- REVIEW ONLY: no production execution. Metadata only; no photo bytes.
CREATE FUNCTION variant_lab.variant_manifest()
RETURNS TABLE(product_id text,max_side integer,version text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $manifest$
 WITH source_versions AS MATERIALIZED (
  SELECT i.product_id,encode(sha256(convert_to(i.image,'UTF8')),'hex') source_sha256
  FROM variant_lab.catalog_product_images i
  JOIN variant_lab.public_catalog_items p ON p.id=i.product_id
  WHERE coalesce(p.payload->>'active','true')<>'false'
   AND EXISTS(SELECT 1 FROM variant_lab.variants v WHERE v.product_id=i.product_id)
 )
 SELECT v.product_id,v.max_side,'h-'||v.source_sha256||'-'||v.variant_sha256
 FROM variant_lab.variants v JOIN source_versions s
 ON s.product_id=v.product_id AND s.source_sha256=v.source_sha256
 ORDER BY v.product_id,v.max_side
$manifest$;
REVOKE ALL ON FUNCTION variant_lab.variant_manifest() FROM PUBLIC;
