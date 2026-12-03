import {isCertifiedTrialResult} from './ironnestTrialSelection.js'

// The growth service returns a nested best candidate, not a normal solve.
// Never render or trust an uncertified subset, a partial kit, or an unknown ID.
export function readProgressiveTrial(result,kits,incumbentKits){
  const fail=message=>{throw new Error(message)}
  if(result?.ok!==true||result.benchmarkOnly!==true||result.progressiveSearch!==true)fail('Respuesta progresiva inválida.')
  const best=result.best,baseline=result.baseline
  if(!best||!baseline||!Array.isArray(best.selectedKitIds)||!Array.isArray(baseline.selectedKitIds))fail('Falta el resultado certificado.')
  const map=new Map(kits.map(k=>[String(k.kitId),k]))
  if(map.size!==kits.length)fail('El lote contiene figuras duplicadas.')
  function check(candidate){
    const ids=candidate.selectedKitIds.map(String)
    if(new Set(ids).size!==ids.length||ids.some(id=>!map.has(id)))fail('El motor devolvió figuras desconocidas o duplicadas.')
    const batch=ids.map(id=>map.get(id))
    if(candidate.kitCount!==batch.length||candidate.pieceCount!==batch.length*2)fail('La cantidad de figuras o piezas no coincide.')
    const checked=isCertifiedTrialResult({ok:true,layoutValidation:candidate.layoutValidation,placements:candidate.placements},batch)
    if(!checked.ok)fail(checked.error)
    const parts=new Map(batch.flatMap(k=>k.parts.map(p=>[String(p.instanceId),p])))
    for(const p of candidate.placements){
      if(!['xCm','yCm','angle','trimXCm','trimYCm'].every(k=>typeof p[k]==='number'&&Number.isFinite(p[k])))fail('La vista previa no tiene coordenadas y compensaciones SVG válidas.')
      if(parts.get(String(p.instanceId))?.allowRotate===false&&Math.abs(p.angle%360)>1e-8)fail('Rotación no permitida.')
    }
    if(typeof candidate.occupancyPct!=='number'||!Number.isFinite(candidate.occupancyPct)||candidate.occupancyPct<0||candidate.occupancyPct>100)fail('Ocupación inválida.')
    if(typeof candidate.usedWidthMm!=='number'||!Number.isFinite(candidate.usedWidthMm)||candidate.usedWidthMm<=0||candidate.usedWidthMm>1230.001)fail('Ancho certificado inválido.')
    return {ids,batch,checked}
  }
  const base=check(baseline),next=check(best)
  const incumbentIds=new Set(incumbentKits.map(k=>String(k.kitId)))
  if(base.ids.length!==incumbentIds.size||base.ids.some(id=>!incumbentIds.has(id)))fail('La base del motor no corresponde a la placa inicial.')
  if(next.batch.length<base.batch.length||best.occupancyPct<baseline.occupancyPct)fail('La búsqueda devolvió un resultado inferior a la base.')
  const counts=batch=>{
    const m=new Map()
    for(const k of batch){const key=String(k.figure).trim().toLowerCase();m.set(key,(m.get(key)||0)+1)}
    return {distinct:m.size,max:Math.max(...m.values())}
  }
  const a=counts(base.batch),b=counts(next.batch)
  if(b.distinct<a.distinct||b.max>a.max)fail('La búsqueda redujo la variedad de la placa.')
  const dropped=base.ids.filter(id=>!next.ids.includes(id)),added=next.ids.filter(id=>!incumbentIds.has(id))
  if(dropped.length&&(!added.length||Math.max(...added.map(id=>Number(map.get(id).priority)))>Math.min(...dropped.map(id=>Number(map.get(id).priority)))))fail('La búsqueda desplazó una figura por otra de menor prioridad.')
  return {batch:next.batch,placements:best.placements,gap:next.checked.gap,width:best.usedWidthMm,density:best.occupancyPct,
    attempts:(Array.isArray(result.trace)?result.trace:[]).filter(t=>t?.accepted===true).map(t=>'Crecimiento '+t.from+' → '+t.to+' · '+String(t.strategy||'')+' · '+String(t.profile||'default')).slice(-8),
    stopReason:String(result.stopReason||'')}
}
