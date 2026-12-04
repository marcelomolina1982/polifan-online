-- REVIEW ONLY. Requires experimental variant storage candidate in the same schema.
-- Metadata never returns the image bytes. Body independently enforces requested version.
CREATE FUNCTION variant_lab.variant_http_meta(p_id text,p_size integer,p_version text)
RETURNS TABLE(version text,bytes integer)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $meta$
 SELECT 'h-'||v.source_sha256||'-'||v.variant_sha256,octet_length(v.image_webp)
 FROM variant_lab.variants v
 JOIN variant_lab.catalog_product_images i ON i.product_id=v.product_id
 JOIN variant_lab.public_catalog_items p ON p.id=i.product_id
 WHERE v.product_id=p_id AND v.max_side=p_size
 AND coalesce(p.payload->>'active','true')<>'false'
 AND v.source_sha256=encode(sha256(convert_to(i.image,'UTF8')),'hex')
 AND p_version='h-'||v.source_sha256||'-'||v.variant_sha256
$meta$;
REVOKE ALL ON FUNCTION variant_lab.variant_http_meta(text,integer,text) FROM PUBLIC;
CREATE FUNCTION variant_lab.variant_http_body(p_id text,p_size integer,p_version text)
RETURNS TABLE(version text,body_base64 text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $body$
 SELECT v.version,replace(encode(v.image_webp,'base64'),E'\n','')
 FROM variant_lab.read_variant(p_id,p_size) v WHERE v.version=p_version
$body$;
REVOKE ALL ON FUNCTION variant_lab.variant_http_body(text,integer,text) FROM PUBLIC;
