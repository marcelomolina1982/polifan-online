# Propuesta aislada: versión de caché del catálogo público

**NO EJECUTAR EN PRODUCCIÓN.** Borrador para revisión, no migración automática.
Fecha de auditoría: 2026-12-03. No incluye datos de clientes ni imágenes.
Se conserva el contrato JSON, permisos existentes, ruta y orden de productos.
Solo cambia v; LEFT JOIN conserva productos sin coincidencia. No modifica filas.
Antes de aplicar, verificar huella, unicidad de product_id, permisos actuales
(anon y service_role, sin ampliar acceso) y probar el servidor de imágenes,
incluida concurrencia y edición de una imagen dentro del mismo segundo.
El servidor actual usa timestamps de segundos y cache immutable: no activar
hasta resolver o acotar ese riesgo. No hay ahorro facturado medido.

Huella MD5 de la definición original: `19079f64c7e55fe748a874a6b3f813f1`.

## Candidato SQL (NO aplicado)

```sql
CREATE OR REPLACE FUNCTION public.get_public_catalog_v2()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
with main as (
  select data, updated_at from public.app_state where id='main' limit 1
), items as (
  select coalesce(jsonb_agg(
    i.payload || jsonb_build_object(
      'image','https://eftksimpkkvmyfurwqii.functions.supabase.co/catalog-image?id=' || replace(i.id,' ','%20') || '&v=' || floor(extract(epoch from coalesce(im.updated_at,i.updated_at)))::bigint
    ) order by i.payload->>'name'
  ),'[]'::jsonb) as value,
  max(i.updated_at) as updated_at
  from public.public_catalog_items i
  left join public.catalog_product_images im on im.product_id=i.id
)
select jsonb_build_object(
  'items',items.value,
  'customerCatalog',items.value,
  'catalogCollections',coalesce(main.data->'catalogCollections','[]'::jsonb),
  'customerSettings',coalesce(main.data->'customerSettings','{}'::jsonb),
  'chatbotSettings',coalesce(main.data->'chatbotSettings','{}'::jsonb),
  'customerReviews',coalesce(main.data->'customerReviews','[]'::jsonb),
  'customerPhotos',coalesce(main.data->'customerPhotos','[]'::jsonb),
  'updatedAt',greatest(items.updated_at,main.updated_at),
  'business',jsonb_build_object('name','Tu Vida en Tinta','whatsapp',coalesce(main.data->'customerSettings'->>'whatsapp','')),
  'pricing',jsonb_build_object('unit',6000,'promo6',25000,'promo12',40000)
)
from main cross join items;
$function$

```

## Restauración exacta de la definición anterior (NO aplicada)

```sql
CREATE OR REPLACE FUNCTION public.get_public_catalog_v2()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
with main as (
  select data, updated_at from public.app_state where id='main' limit 1
), items as (
  select coalesce(jsonb_agg(
    i.payload || jsonb_build_object(
      'image','https://eftksimpkkvmyfurwqii.functions.supabase.co/catalog-image?id=' || replace(i.id,' ','%20') || '&v=' || floor(extract(epoch from i.updated_at))::bigint
    ) order by i.payload->>'name'
  ),'[]'::jsonb) as value,
  max(i.updated_at) as updated_at
  from public.public_catalog_items i
)
select jsonb_build_object(
  'items',items.value,
  'customerCatalog',items.value,
  'catalogCollections',coalesce(main.data->'catalogCollections','[]'::jsonb),
  'customerSettings',coalesce(main.data->'customerSettings','{}'::jsonb),
  'chatbotSettings',coalesce(main.data->'chatbotSettings','{}'::jsonb),
  'customerReviews',coalesce(main.data->'customerReviews','[]'::jsonb),
  'customerPhotos',coalesce(main.data->'customerPhotos','[]'::jsonb),
  'updatedAt',greatest(items.updated_at,main.updated_at),
  'business',jsonb_build_object('name','Tu Vida en Tinta','whatsapp',coalesce(main.data->'customerSettings'->>'whatsapp','')),
  'pricing',jsonb_build_object('unit',6000,'promo6',25000,'promo12',40000)
)
from main cross join items;
$function$

```

## Resultado de consultas de solo lectura
- 168 productos antes y después, 168 identificadores coincidentes.
- 0 cambios de metadatos, 0 cambios de ruta, 0 URL faltantes.
- 132 versiones corregidas; 36 sin cambios.
- 5 casos sintéticos de versión y codificación básica aprobados.
- El cambio de URL podría causar una primera descarga; ahorro real no medido.
- No hay pruebas de navegación, CDN o función desplegada con el candidato.
