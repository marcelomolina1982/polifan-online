-- DRAFT: deploy only together with the verified client, after staging tests.
-- Security invoker: preserves the current authenticated RLS and original CAS.
create or replace function public.patch_v2_catalog_delta(
 p_delta jsonb,p_other_patch jsonb,p_expected_revisions jsonb,p_updated_by uuid default null
) returns table(updated_at timestamptz)
language plpgsql security invoker set search_path='' set statement_timeout='90s' as $$
declare
 v_catalog jsonb; v_map jsonb; v_item jsonb; v_op jsonb; v_id text; v_field text;
 v_new jsonb; v_seen text[]:=array[]::text[]; v_count integer;
begin
 if auth.uid() is null then raise exception 'No autorizado'; end if;
 if jsonb_typeof(p_delta) is distinct from 'object'
    or jsonb_typeof(p_delta->'updates') is distinct from 'array'
    or jsonb_typeof(p_delta->'deletes') is distinct from 'array'
    or jsonb_typeof(p_delta->'order') is distinct from 'array'
    or jsonb_typeof(p_other_patch) is distinct from 'object'
    or jsonb_typeof(p_expected_revisions) is distinct from 'object'
    or not (p_expected_revisions ? 'customerCatalog')
    or exists(select 1 from jsonb_object_keys(p_other_patch) k where k not in ('catalogCollections','customerSettings'))
 then raise exception 'Delta de catálogo inválido'; end if;

 -- Lock the same row as CAS before reconstructing the array.
 select s.data->'customerCatalog' into v_catalog from public.app_state s where s.id='main' for update;
 if jsonb_typeof(v_catalog) is distinct from 'array' then raise exception 'Catálogo no disponible'; end if;
 if exists(select 1 from jsonb_array_elements(v_catalog) x where jsonb_typeof(x->'id') is distinct from 'string' or btrim(x->>'id')='') then raise exception 'Id inválido'; end if;
 select coalesce(jsonb_object_agg(x->>'id',x),'{}'::jsonb), count(distinct x->>'id') into v_map,v_count from jsonb_array_elements(v_catalog) x;
 if v_count<>jsonb_array_length(v_catalog) then raise exception 'Ids duplicados'; end if;

 for v_item in select value from jsonb_array_elements(p_delta->'deletes') loop
  if jsonb_typeof(v_item) is distinct from 'string' then raise exception 'Id inválido'; end if;
  v_id:=v_item#>>'{}';
  if not (v_map ? v_id) or v_id=any(v_seen) then raise exception 'Baja inválida'; end if;
  v_seen:=array_append(v_seen,v_id); v_map:=v_map-v_id;
 end loop;
 for v_op in select value from jsonb_array_elements(p_delta->'updates') loop
  v_id:=v_op->>'id';
  if jsonb_typeof(v_op) is distinct from 'object' or jsonb_typeof(v_op->'id') is distinct from 'string' or coalesce(btrim(v_id),'')=''
     or jsonb_typeof(v_op->'create') is distinct from 'boolean'
     or jsonb_typeof(v_op->'set') is distinct from 'object'
     or jsonb_typeof(v_op->'remove') is distinct from 'array'
     or v_id=any(v_seen) or (v_op->'set' ? 'id')
     or exists(select 1 from jsonb_array_elements(v_op->'remove') f where jsonb_typeof(f) is distinct from 'string' or f#>>'{}'='id')
     or ((v_op->>'create')::boolean=(v_map ? v_id))
  then raise exception 'Cambio de producto inválido'; end if;
  v_seen:=array_append(v_seen,v_id);
  v_item:=coalesce(v_map->v_id,jsonb_build_object('id',v_id))||(v_op->'set');
  for v_field in select value from jsonb_array_elements_text(v_op->'remove') loop
   v_item:=v_item-v_field;
  end loop;
  v_map:=jsonb_set(v_map,array[v_id],v_item,true);
 end loop;
 if exists(select 1 from jsonb_array_elements(p_delta->'order') x where jsonb_typeof(x) is distinct from 'string') then raise exception 'Orden inválido'; end if;
 select count(*) into v_count from jsonb_object_keys(v_map);
 if jsonb_array_length(p_delta->'order')<>v_count
    or (select count(distinct value) from jsonb_array_elements_text(p_delta->'order'))<>v_count
    or exists(select 1 from jsonb_array_elements_text(p_delta->'order') o(id) where not (v_map ? o.id))
 then raise exception 'Orden de catálogo incompleto'; end if;
 select coalesce(jsonb_agg(v_map->o.id order by o.n),'[]'::jsonb) into v_new
 from jsonb_array_elements_text(p_delta->'order') with ordinality o(id,n);
 -- Original CAS validates all expected revisions, runs the existing guards/triggers,
 -- and makes the write atomic. No independent or unguarded writes.
 return query select r.updated_at from public.patch_v2_sections_cas(
   p_other_patch||jsonb_build_object('customerCatalog',v_new),p_expected_revisions,p_updated_by
 ) r;
end;
$$;
revoke all on function public.patch_v2_catalog_delta(jsonb,jsonb,jsonb,uuid) from public,anon;
grant execute on function public.patch_v2_catalog_delta(jsonb,jsonb,jsonb,uuid) to authenticated,service_role;
