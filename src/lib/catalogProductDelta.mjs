// Build a field-level delta from the same verified snapshot used by CAS.
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const json=x=>JSON.stringify(x)
function indexed(items){
  if(!Array.isArray(items))return null
  const map=new Map()
  for(const item of items){
    if(!plain(item)||typeof item.id!=='string'||!item.id.trim()||map.has(item.id))return null
    map.set(item.id,item)
  }
  return map
}
export function buildCatalogDelta(before,after){
  // Compare the JSON representation actually sent to PostgREST. Undefined
  // object properties disappear on the wire, so they must be removed too.
  let a,b
  try{a=indexed(JSON.parse(json(before)));b=indexed(JSON.parse(json(after)))}catch{return null}
  if(!a||!b)return null
  const updates=[],deletes=[...a.keys()].filter(id=>!b.has(id)),order=[...b.keys()]
  for(const [id,item] of b){
    const old=a.get(id),set=Object.fromEntries(Object.entries(item).filter(([k,v])=>k!=='id'&&(!old||!Object.hasOwn(old,k)||json(old[k])!==json(v)))),remove=old?Object.keys(old).filter(k=>k!=='id'&&!Object.hasOwn(item,k)):[]
    if(!old||Object.keys(set).length||remove.length)updates.push({id,create:!old,set,remove})
  }
  return {updates,deletes,order}
}
export function applyCatalogDelta(before,delta){
  const map=indexed(before);if(!map)throw Error('Invalid baseline')
  for(const id of delta.deletes)if(!map.delete(id))throw Error('Unknown delete')
  for(const op of delta.updates){
    if(op.create===map.has(op.id)||Object.hasOwn(op.set,'id')||op.remove.includes('id'))throw Error('Invalid update')
    const next={...(map.get(op.id)||{id:op.id}),...op.set}
    for(const k of op.remove)delete next[k]
    map.set(op.id,next)
  }
  if(delta.order.length!==map.size||new Set(delta.order).size!==map.size||delta.order.some(id=>!map.has(id)))throw Error('Invalid order')
  return delta.order.map(id=>map.get(id))
}
export function chooseCatalogDelta(before,after){
  const delta=buildCatalogDelta(before,after)
  if(!delta)return null
  // Large replacements or very small catalogs retain the old full-patch path.
  return json(delta).length<json(after).length*.8?delta:null
}
