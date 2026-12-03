// Pure, read-only helpers for the standalone IronNest trial page.
// A candidate is a complete base+tapa kit. Never split or fabricate pieces.
// Priority mode preserves the original pendingCutByDelivery ordering.
// Variety mode is an explicit OPT-IN; it may postpone urgent copies of one model.
export const TRIAL_MIN_GAP_MM=3
export const TRIAL_COUNT_OPTIONS=[10,11,12,13,14,15,16,17,18]
export const TRIAL_MAX_ELAPSED_MS=270000
export const TRIAL_FALLBACK_MIN_TIME_MS=35000

export function selectTrialKits(kits,count,mode='priority'){
  const source=Array.isArray(kits)?kits.filter(k=>Array.isArray(k?.parts)?k.parts.length===2:Array.isArray(k?.components)&&k.components.length===2):[]
  const limit=Math.max(0,Math.min(source.length,Math.trunc(Number(count)||0)))
  if(mode!=='variety'&&mode!=='capacity')return source.slice(0,limit)
  const byFigure=new Map()
  for(const kit of source){
    const key=String(kit.figure||kit.kitId||'').normalize('NFC').toLocaleLowerCase('es-AR').trim()
    if(!byFigure.has(key))byFigure.set(key,[])
    byFigure.get(key).push(kit)
  }
  const buckets=[...byFigure.values()]
  const result=[]
  const firstTarget=mode==='capacity'?Math.min(limit,10):limit
  // Round robin maintains the existing priority WITHIN each product model,
  // but alternates figures between models for the diagnostic trial.
  for(let offset=0;result.length<firstTarget;offset++){
    let added=false
    for(const bucket of buckets){
      if(bucket[offset]){
        result.push(bucket[offset])
        added=true
        if(result.length===firstTarget)break
      }
    }
    if(!added)break
  }
  if(mode==='capacity'&&result.length<limit){
    const keyOf=k=>String(k.figure||k.kitId||'').normalize('NFC').toLocaleLowerCase('es-AR').trim()
    const already=new Set(result)
    const counts=new Map()
    for(const kit of result){
      const key=keyOf(kit)
      counts.set(key,(counts.get(key)||0)+1)
    }
    const area=k=>(k.parts||k.components||[]).reduce((sum,p)=>{
      const w=Number(p.sourceWidthCm??p.widthCm??p.originalWidthCm??0)
      const h=Number(p.sourceHeightCm??p.heightCm??p.originalHeightCm??0)
      return sum+(w>0&&h>0?w*h:Infinity)
    },0)
    const alternatives=source.map((kit,index)=>({kit,index,area:area(kit)}))
      .filter(x=>!already.has(x.kit))
      .sort((a,b)=>a.area-b.area||a.index-b.index)
    for(const {kit} of alternatives){
      if(result.length>=limit)break
      const key=keyOf(kit)
      if((counts.get(key)||0)>=2)continue
      result.push(kit)
      counts.set(key,(counts.get(key)||0)+1)
      already.add(kit)
    }
    // If there are fewer model choices than requested, keep the full unit
    // count truthful rather than claiming a 15-figure result from 10 pieces.
    for(const {kit} of alternatives){
      if(result.length>=limit)break
      if(already.has(kit))continue
      result.push(kit)
      already.add(kit)
    }
  }
  return result
}

export function trialModelSummary(kits){
  const counts=new Map()
  for(const kit of kits||[]){
    const name=String(kit.figure||'Figura sin nombre')
    counts.set(name,(counts.get(name)||0)+1)
  }
  return [...counts.entries()].map(([figure,qty])=>({figure,qty}))
}

export function canFallbackToTwelve({requested,completed,remainingMs,packingFailure}){
  return requested>12 && completed===0 && packingFailure===true &&
    Number(remainingMs)>=TRIAL_FALLBACK_MIN_TIME_MS
}

export function isPackingFailureResponse(status,body){
  const error=String(body?.result?.error||body?.error||'')
  return [200,422,500,504].includes(Number(status)) && /IronNest acomodo|IronNest no encontro una distribucion completa|faltaron|lote completo|No se encontraron ambas piezas adicionales|no encontro|IronNest supero \d+ segundos|IronNest excedi[oó] el l[ií]mite duro/i.test(error)
}

export function isCertifiedTrialResult(result,kits){
  const expected=new Map()
  for(const kit of kits||[]){
    if(!Array.isArray(kit.parts)||kit.parts.length!==2)return {ok:false,error:'Cada figura debe tener exactamente base y tapa.'}
    for(const part of kit.parts){
      const id=String(part.instanceId||'')
      if(!id||expected.has(id))return {ok:false,error:'Una pieza tiene un identificador vacío o duplicado.'}
      expected.set(id,String(kit.kitId))
    }
  }
  const placed=result?.placements||[]
  if(result?.ok!==true||result?.layoutValidation?.ok!==true||placed.length!==expected.size){
    return {ok:false,error:'El motor no certificó todas las piezas.'}
  }
  const seen=new Set()
  for(const piece of placed){
    const id=String(piece.instanceId||'')
    if(seen.has(id)||expected.get(id)!==String(piece.kitId||'')){
      return {ok:false,error:'Pieza duplicada, faltante o perteneciente a otra figura.'}
    }
    seen.add(id)
  }
  const validation=result.layoutValidation
  const gap=Number(validation.minimumMeasuredGapMm)
  if(!Number.isFinite(gap)||gap<TRIAL_MIN_GAP_MM-1e-6||
     (validation.gapViolations||[]).length>0 ||
     (validation.outsidePlate||[]).length>0 ||
     (validation.strictOutsidePlate||[]).length>0 ||
     Number(validation.conflicts??validation.collisionCount??0)!==0){
    return {ok:false,error:'Infracción de separación, colisiones o límites de la placa.'}
  }
  return {ok:true,gap}
}
