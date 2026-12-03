// Pure helpers for the read-only staging laboratory. No production state.
export const PROGRESSIVE_START_KITS=10
export const PROGRESSIVE_RESERVE_MS=16000

export function trialKitEnvelopeAreaCm2(kit){
  return (kit?.parts||[]).reduce((sum,p)=>{
    const w=Number(p.sourceWidthCm??p.widthCm??0),h=Number(p.sourceHeightCm??p.heightCm??0)
    return sum+(Number.isFinite(w)&&Number.isFinite(h)&&w>0&&h>0?w*h:Infinity)
  },0)
}

export function orderedGrowthCandidates(requested,placed,selectionMode='priority'){
  const already=new Set((placed||[]).map(k=>String(k.kitId)))
  const extras=(requested||[]).filter(k=>!already.has(String(k.kitId)))
  if(selectionMode!=='variety')return extras
  // The varied test has no hard delivery priority. Try geometrically smaller
  // complete kits first. This is only a heuristic, never a cutting decision.
  return extras.map((kit,index)=>({kit,index,area:trialKitEnvelopeAreaCm2(kit)}))
    .sort((a,b)=>a.area-b.area||a.index-b.index)
    .map(x=>x.kit)
}

export function deferredTrialKits(requested,placed){
  const used=new Set((placed||[]).map(k=>String(k.kitId)))
  return (requested||[]).filter(k=>!used.has(String(k.kitId)))
}

export function shouldTryProgressiveGrowth({have,requested,elapsedMs,budgetMs,reserveMs=PROGRESSIVE_RESERVE_MS}){
  return have>=PROGRESSIVE_START_KITS &&
    have<requested &&
    Number(budgetMs)-Number(elapsedMs)>=reserveMs+130000
}

export function isBetterCertifiedTrial(candidate,incumbent){
  if(!candidate?.certificateOk)return false
  if(!incumbent?.certificateOk)return true
  if(candidate.count!==incumbent.count)return candidate.count>incumbent.count
  // Never replace an equal-count plate just for cosmetics in staging.
  return false
}
