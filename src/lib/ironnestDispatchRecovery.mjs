// Recovery must bind a job to the exact dated queue and exact submitted parts.
export function day(k){
 const d=String(k?.date||'').slice(0,10)
 return /^\d{4}-\d{2}-\d{2}$/.test(d)?d:'9999-12-31'
}
export async function queueFingerprint(kits,multiplier){
 const input=JSON.stringify([Number(multiplier),kits.map(k=>[k.kitId,k.figure,day(k),k.parts.map(p=>[p.instanceId,p.role,p.sourceWidthCm,p.sourceHeightCm,p.svgText])])])
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input))
 return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('')
}
export function recoverySelection(all,ids,placements){
 if(!Array.isArray(ids)||!ids.length||new Set(ids.map(String)).size!==ids.length)return null
 const map=new Map(all.map(k=>[String(k.kitId),k]))
 const picked=ids.map(id=>map.get(String(id)))
 if(picked.some(k=>!k))return null
 const selected=new Set(ids.map(String))
 const remaining=all.filter(k=>!selected.has(String(k.kitId))).map(day).sort()
 if(remaining.length&&picked.some(k=>day(k)>remaining[0]))return null
 if(placements!==undefined){
  const expected=new Map(picked.flatMap(k=>k.parts.map(p=>[String(p.instanceId),String(k.kitId)])))
  if(!Array.isArray(placements)||placements.length!==expected.size)return null
  const seen=new Set()
  for(const p of placements){
   const id=String(p.instanceId||'')
   if(seen.has(id)||!expected.has(id)||expected.get(id)!==String(p.kitId))return null
   seen.add(id)
  }
 }
 return picked
}
