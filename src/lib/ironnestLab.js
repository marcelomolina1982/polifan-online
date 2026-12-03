const DEFAULT_IRONNEST_LAB_URL='https://polifan-ironnest-hardbound-lab.onrender.com'

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const STATUS_FETCH_TIMEOUT_MS=20000
async function fetchStatus(url,signal){
  const controller=new AbortController()
  const timeout=setTimeout(()=>controller.abort(),STATUS_FETCH_TIMEOUT_MS)
  const abort=()=>controller.abort()
  signal?.addEventListener('abort',abort,{once:true})
  try{return await fetch(url,{signal:controller.signal})}
  catch(error){if(controller.signal.aborted&&!signal?.aborted)throw new Error('IronNest no respondió al consultar el estado durante 20 segundos. El trabajo se conserva para recuperarlo.');throw error}
  finally{clearTimeout(timeout);signal?.removeEventListener('abort',abort)}
}
export const isIronNestIncompleteKitError=error=>/IronNest acomodo \d+ piezas, pero faltaron \d+|IronNest no devolvió el lote completo|piezas incompletas o sin certificar/i.test(String(error?.message||error||''))
export const isIronNestTransientError=error=>/no respondió|failed to fetch|networkerror|network error|load failed|fetch|respuesta transitoria \((?:408|425|429|500|502|503|504)\)|IronNest laboratorio supero \d+ segundos/i.test(String(error?.message||error||''))

export function ironNestLabUrl(){
  const configured=String((import.meta.env.VITE_IRONNEST_LAB_URL)||'').trim()
  return (configured||DEFAULT_IRONNEST_LAB_URL).replace(/\/$/,'')
}

export function buildIronNestPayload(kits,{optimizationMode='fast'}={}){
  return {
    optimizationMode,
    kits:(kits||[]).map(k=>({
      kitId:k.kitId,
      figure:k.figure,
      priority:k.priority,
      date:k.date||'',
      source:k.source||'pedido',
      parts:(k.parts||[]).map(part=>({
        instanceId:part.instanceId,
        id:part.id,
        kitId:part.kitId,
        figure:part.figure,
        name:part.name,
        role:part.role||'simple',
        sourceWidthCm:Number(part.sourceWidthCm??part.sourceWidth??part.widthCm??part.width),
        sourceHeightCm:Number(part.sourceHeightCm??part.sourceHeight??part.heightCm??part.height),
        allowRotate:part.allowRotate!==false,
        svgText:part.svgText
      }))
    }))
  }
}

async function readJson(response){
  const text=await response.text()
  try{return JSON.parse(text)}catch{
    if([408,425,429,500,502,503,504].includes(Number(response.status)))throw new Error(`IronNest devolvio una respuesta transitoria (${response.status})`)
    throw new Error(`IronNest devolvio una respuesta invalida (${response.status})`)
  }
}

export async function resumeIronNestLabJob(jobId,{pollMs=1500,timeoutMs=900000,startedAt=Date.now(),signal,onProgress}={}){
  if(!jobId)throw new Error('Falta el identificador del trabajo IronNest.')
  const base=ironNestLabUrl(),start=Number(startedAt||Date.now())
  while(Date.now()-start<timeoutMs){
    if(signal?.aborted)throw new DOMException('Operacion cancelada','AbortError')
    const statusResponse=await fetchStatus(`${base}/ironnest/solve-status?id=${encodeURIComponent(jobId)}`,signal)
    const status=await readJson(statusResponse),elapsed=(Date.now()-start)/1000
    if(statusResponse.status===202){onProgress?.({stage:`Recuperando trabajo IronNest · ${status.status||'calculando'}…`,elapsed});await sleep(pollMs);continue}
    if(!statusResponse.ok||!status?.ok||!status?.result?.ok)throw new Error(status?.result?.error||status?.error||`IronNest rechazo el lote (${statusResponse.status}).`)
    return {...status.result,jobId,labUrl:base}
  }
  throw new Error(`IronNest supero ${Math.round(timeoutMs/1000)} segundos.`)
}

// Re-entering the page resumes only the last server job, not the entire
// original sequence of layout variants. If a ten-kit job ended with a missing
// piece, continue with a fresh nine-complete-kit search rather than stopping.
// Validate exactly the pieces in one certified complete-kit result. This is
// also used when comparing a resumed job to the last known good layout.
export function isCertifiedCompleteKitResult(result,kits){
  if(!result?.ok||!result?.layoutValidation?.ok||!Array.isArray(kits)||!kits.length)return false
  const expected=new Map(),kitIds=new Set()
  for(const kit of kits){
    const kitId=String(kit?.kitId||'')
    if(!kitId||kitIds.has(kitId)||!Array.isArray(kit.parts)||!kit.parts.length)return false
    kitIds.add(kitId)
    for(const part of kit.parts){
      const partId=String(part?.instanceId||'')
      if(!partId||expected.has(partId))return false
      expected.set(partId,kitId)
    }
  }
  const placements=result.placements
  if(!Array.isArray(placements)||placements.length!==expected.size)return false
  const received=new Set()
  for(const placement of placements){
    const partId=String(placement?.instanceId||'')
    const kitId=String(placement?.kitId||'')
    if(!expected.has(partId)||expected.get(partId)!==kitId||received.has(partId))return false
    received.add(partId)
  }
  const cert=result.layoutValidation
  const gap=Number(cert.minimumMeasuredGapMm)
  const conflicts=Number(cert.conflicts??cert.collisionCount??0)
  const outside=(cert.strictOutsidePlate||[]).length+(cert.outsidePlate||[]).length
  return Number.isFinite(gap)&&gap>=3&&conflicts===0&&outside===0
}

// More complete figures outrank width or gap. When the count is tied, preserve
// the most urgent figures before using a smaller positive occupied width.
function preferCertifiedKitResult(candidate,incumbent,allKits){
  if(candidate.selectedKits.length!==incumbent.selectedKits.length)
    return candidate.selectedKits.length>incumbent.selectedKits.length
  const urgent=new Set([...allKits].sort((a,b)=>kitPriority(a)-kitPriority(b)).slice(0,4).map(k=>String(k.kitId)))
  const coverage=x=>x.selectedKits.filter(k=>urgent.has(String(k.kitId))).length
  if(coverage(candidate)!==coverage(incumbent))return coverage(candidate)>coverage(incumbent)
  const a=Number(candidate.usedWidthMm),b=Number(incumbent.usedWidthMm)
  return Number.isFinite(a)&&Number.isFinite(b)&&a>0&&b>0&&a+2.5<b
}

export async function recoverIronNestJobWithNineFallback(active,kits,{
  pollMs=1500,
  timeoutMs=20*60*1000,
  signal,
  onProgress,
  onJobStarted
}={}){
  if(!active?.jobId)throw new Error('Falta el identificador del trabajo IronNest.')
  const jobKits=(kits||[]).filter(k=>(active.kitIds||[]).some(id=>String(id)===String(k.kitId)))
  try{
    const recovered=await resumeIronNestLabJob(active.jobId,{
      pollMs,timeoutMs,startedAt:active.jobStartedAt||active.startedAt,signal,onProgress
    })
    // A recovered job bypasses solveBatch. Certify every expected part,
    // its owning kit, the 3mm production gap and all plate boundaries explicitly.
    if(jobKits.length!==(active.kitIds||[]).length||
       !isCertifiedCompleteKitResult(recovered,jobKits))
      throw new Error('IronNest devolvió piezas incompletas o sin certificar.')
    const latest={...recovered,selectedKits:jobKits,recoveredNine:false}
    const prior=active.fallbackResult
    const priorIds=(prior?.selectedKits||[]).map(k=>String(k.kitId||''))
    const priorKits=priorIds.map(id=>(kits||[]).find(k=>String(k.kitId)===id)).filter(Boolean)
    if(prior?.jobId&&priorKits.length===priorIds.length&&
       isCertifiedCompleteKitResult(prior,priorKits)){
      const stored={...prior,selectedKits:priorKits,recoveredNine:false,restoredBest:true}
      if(preferCertifiedKitResult(stored,latest,kits)){
        onProgress?.({stage:'IronNest recuperó y conservó la mejor placa certificada anterior…'})
        return stored
      }
    }
    return latest
  }catch(error){
    // No new work on network failures: the same server job may still be alive.
    // Never retry a nine-kit job: avoid loops across browser reloads.
    if(!isIronNestIncompleteKitError(error)||jobKits.length!==10||
       (active.kitIds||[]).length!==10)throw error
    onProgress?.({stage:'IronNest rechazó una pieza incompleta; buscando 9 figuras completas certificadas…'})
    const alternative=await solveCompleteKitsWithIronNestLab(kits,{
      targetComplete:9,maxGrowth:9,optimizationMode:active.optimizationMode==='compact'?'compact':'fast',pollMs,signal,onProgress,onJobStarted
    })
    if(alternative.selectedKits.length!==9||!alternative.layoutValidation?.ok)
      throw new Error('No se pudo certificar una placa de 9 figuras completas.')
    return {...alternative,recoveredNine:true,fallbackUsed:true,requestedComplete:10}
  }
}

export async function solveWithIronNestLab(kits,{
  optimizationMode='fast',
  pollMs=1500,
  timeoutMs=900000,
  signal,
  onProgress,
  onJobStarted
}={}){
  if(!Array.isArray(kits)||!kits.length)throw new Error('No hay kits completos para enviar a IronNest.')
  const pieceCount=kits.reduce((sum,k)=>sum+(k.parts?.length||0),0)
  if(pieceCount>60)throw new Error(`IronNest laboratorio admite hasta 60 piezas por intento; este lote tiene ${pieceCount}.`)
  const base=ironNestLabUrl()
  const payload=buildIronNestPayload(kits,{optimizationMode})
  onProgress?.({stage:'IronNest laboratorio · enviando kits completos…',percent:5})
  const startResponse=await fetch(`${base}/ironnest/solve-start`,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal
  })
  const started=await readJson(startResponse)
  if(!startResponse.ok||!started?.ok||!started?.jobId)throw new Error(started?.error||`No se pudo iniciar IronNest (${startResponse.status}).`)
  const jobId=started.jobId,start=Date.now()
  onJobStarted?.({jobId,labUrl:base,startedAt:start})
  while(Date.now()-start<timeoutMs){
    if(signal?.aborted)throw new DOMException('Operacion cancelada','AbortError')
    await sleep(pollMs)
    const statusResponse=await fetchStatus(`${base}/ironnest/solve-status?id=${encodeURIComponent(jobId)}`,signal)
    const status=await readJson(statusResponse)
    const elapsed=(Date.now()-start)/1000
    if(statusResponse.status===202){
      onProgress?.({stage:`IronNest laboratorio · ${status.status||'calculando'}…`,percent:Math.min(92,8+elapsed/2),elapsed})
      continue
    }
    if(!statusResponse.ok||!status?.ok||!status?.result?.ok){
      throw new Error(status?.result?.error||status?.error||`IronNest rechazo el lote (${statusResponse.status}).`)
    }
    const result=status.result
    const minimumGap=result.layoutValidation?.minimumMeasuredGapMm
    onProgress?.({stage:'IronNest laboratorio · geometria validada',percent:100,elapsed,minimumGapMm:minimumGap})
    return {...result,jobId,labUrl:base}
  }
  throw new Error(`IronNest laboratorio supero ${Math.round(timeoutMs/1000)} segundos.`)
}


function completeKitPieceCount(kits){
  return (kits||[]).reduce((sum,k)=>sum+(k.parts?.length||0),0)
}

function kitAreaScore(kit){
  return (kit.parts||[]).reduce((sum,p)=>sum+Number(p.sourceWidthCm??p.sourceWidth??p.widthCm??p.width??0)*Number(p.sourceHeightCm??p.sourceHeight??p.heightCm??p.height??0),0)
}

function kitPriority(k){return Number(k?.priority??999999)}

// The normal strategy is deliberately unchanged. In compact mode, also try
// replacing geometrically awkward urgent kits, while preserving complete kits.
// These are candidate subsets, not certified layouts; the server still validates.
export function uniqueKitVariants(kits,target,{explore=false}={}){
  const ordered=[...(kits||[])].sort((a,b)=>kitPriority(a)-kitPriority(b))
  const variants=[],seen=new Set()
  const push=(label,list)=>{
    const used=new Set()
    const picked=list.filter(k=>{const id=String(k.kitId);if(used.has(id))return false;used.add(id);return true}).slice(0,target)
    if(picked.length!==target||completeKitPieceCount(picked)>60)return
    const key=picked.map(k=>k.kitId).sort().join('|')
    if(seen.has(key))return
    seen.add(key);variants.push({key,label,kits:picked})
  }
  push('prioridad',ordered)
  const urgent=ordered.slice(0,Math.max(target,Math.ceil(target*2.2)))
  const byArea=(a,b)=>kitAreaScore(a)-kitAreaScore(b)||kitPriority(a)-kitPriority(b)
  push('urgentes compactos',[...urgent].sort(byArea))
  const keep=Math.min(Math.max(2,Math.floor(target/3)),target)
  const first=ordered.slice(0,keep),firstIds=new Set(first.map(k=>String(k.kitId)))
  const compactRest=ordered.filter(k=>!firstIds.has(String(k.kitId))).sort(byArea)
  if(explore&&ordered.length>target){
    // Try alternative ten-figure groups earlier, before all the available
    // compute budget is spent on one expensive, impossible large figure.
    const original=ordered.slice(0,target)
    const largeFirst=[...original].sort((a,b)=>kitAreaScore(b)-kitAreaScore(a)||kitPriority(b)-kitPriority(a))
    const alternatives=ordered.slice(target).sort(byArea).slice(0,6)
    for(let i=0;i<Math.min(3,largeFirst.length,alternatives.length);i++){
      const dropId=String(largeFirst[i].kitId)
      push(`reemplazar grande ${i+1}`,[...original.filter(k=>String(k.kitId)!==dropId),alternatives[i]])
    }
    push('mitad urgentes + compactos',[...original.slice(0,Math.ceil(target/2)),...compactRest])
  }
  push('compactos globales',[...ordered].sort(byArea))
  push('prioridad + compactos',[...first,...compactRest])
  if(explore){
    const thinness=k=>{
      const parts=k.parts||[]
      return parts.length?Math.max(...parts.map(p=>{
        const w=Number(p.sourceWidthCm||p.widthCm||1),h=Number(p.sourceHeightCm||p.heightCm||1)
        return Math.max(w,h)/Math.max(0.01,Math.min(w,h))
      })):1
    }
    push('figuras estrechas',[...urgent].sort((a,b)=>thinness(b)-thinness(a)||byArea(a,b)))
    push('alternancia compacta',[...ordered.slice(0,2),...ordered.slice(2).sort(byArea)])
  }
  return variants
}

export async function solveCompleteKitsWithIronNestLab(kits,{
  targetComplete=10,
  maxGrowth=16,
  optimizationMode='fast',
  signal,
  onProgress,
  onJobStarted,
  pollMs=1500
}={}){
  const ordered=[...(Array.isArray(kits)?kits:[])].sort((a,b)=>kitPriority(a)-kitPriority(b))
  if(!ordered.length)throw new Error('No hay kits completos para calcular.')

  const startedOverall=Date.now()
  const MAX_TOTAL_SOLVE_MS=8*60*1000
  // Reservar tiempo para ensayar 9 figuras completas si las 10 no entran.
  // Antes, los intentos de 10 podían agotar los 8 minutos disponibles.
  const NINE_FALLBACK_RESERVE_MS=200000
  const MIN_ATTEMPT_MS=25000
  const baseTarget=Math.min(Math.max(1,Number(targetComplete)||10),10,ordered.length)
  let best=null
  const solveBatch=async(batch,label,timeoutMs=150000)=>{
    onProgress?.({stage:`IronNest · ${label} (${batch.length} figuras)…`,percent:5,completeFigures:best?.selectedKits?.length||0})
    const result=await solveWithIronNestLab(batch,{
      optimizationMode,timeoutMs,signal,onProgress,pollMs,
      onJobStarted:j=>onJobStarted?.({...j,kitIds:batch.map(k=>k.kitId),fallbackResult:best?{...best,selectedKits:best.selectedKits.map(k=>({kitId:k.kitId}))}:null})
    })
    // Una figura sólo cuenta si se recibió CADA una de sus piezas.
    // Nunca convertir un resultado parcial en una placa certificada.
    const expected=new Set(batch.flatMap(k=>(k.parts||[]).map(p=>String(p.instanceId))))
    const received=(result.placements||[]).map(p=>String(p.instanceId||''))
    if(!result.ok||!result.layoutValidation?.ok||received.length!==expected.size||
       new Set(received).size!==expected.size||received.some(id=>!expected.has(id)))
      throw new Error(result.error||'IronNest devolvió piezas incompletas o sin certificar.')
    // A successful HTTP result is not enough: never make it the "best"
    // candidate unless it passes the same hard physical rules as the UI.
    const certificate=result.layoutValidation||{}
    const measuredGap=Number(certificate.minimumMeasuredGapMm)
    const conflicts=Number(certificate.conflicts??certificate.collisionCount??0)
    const outside=(certificate.strictOutsidePlate||[]).length+(certificate.outsidePlate||[]).length
    if(!Number.isFinite(measuredGap)||measuredGap<3||conflicts!==0||outside!==0)
      throw new Error(`IronNest rechazó un candidato geométrico: gap ${Number.isFinite(measuredGap)?measuredGap.toFixed(3):'-'} mm, conflictos ${conflicts}, borde ${outside}.`)
    const ids=new Set((result.placements||[]).map(p=>String(p.kitId||'')).filter(Boolean))
    const selected=batch.filter(k=>ids.has(String(k.kitId)))
    if(selected.length!==batch.length)throw new Error(result.error||'IronNest no devolvió el lote completo.')
    return {...result,selectedKits:selected,kitCount:selected.length}
  }

  // La prioridad define qué figuras deben intentarse primero, pero no obliga a
  // que las primeras 10 sean geométricamente compatibles. Probamos unas pocas
  // variantes determinísticas de 10 y conservamos la primera certificada.
  const baseVariants=uniqueKitVariants(ordered,baseTarget,{explore:optimizationMode==='compact'})
  let lastBaseError=null
  let placementFailureSeen=false
  const incompletePlacement=isIronNestIncompleteKitError
  const reserved=baseTarget===10?NINE_FALLBACK_RESERVE_MS:0
  for(const variant of baseVariants){
    const baseRemaining=MAX_TOTAL_SOLVE_MS-reserved-(Date.now()-startedOverall)
    if(baseRemaining<MIN_ATTEMPT_MS)break
    try{
      best=await solveBatch(variant.kits,`base productiva · ${variant.label}`,Math.min(135000,baseRemaining))
      break
    }catch(error){
      if(isIronNestTransientError(error)||error?.name==='AbortError')throw error
      if(incompletePlacement(error))placementFailureSeen=true
      lastBaseError=error
    }
  }
  // Un error geométrico de 10 figuras abre una alternativa de 9 completas,
  // pero sólo si queda tiempo suficiente y la certificación valida TODO.
  if(!best&&baseTarget===10&&(placementFailureSeen||optimizationMode==='compact')){
    const fallbackVariants=uniqueKitVariants(ordered,9)
    if(optimizationMode==='compact'){
      const seenNine=new Set(fallbackVariants.map(v=>v.key))
      for(const variant of uniqueKitVariants(ordered,9,{explore:true})){
        if(!seenNine.has(variant.key)){fallbackVariants.push(variant);seenNine.add(variant.key)}
      }
    }
    for(const variant of fallbackVariants){
      const fallbackRemaining=MAX_TOTAL_SOLVE_MS-(Date.now()-startedOverall)
      if(fallbackRemaining<MIN_ATTEMPT_MS)break
      try{
        best=await solveBatch(variant.kits,`base alternativa certificada de 9 · ${variant.label}`,Math.min(135000,fallbackRemaining))
        break
      }catch(error){
        if(isIronNestTransientError(error)||error?.name==='AbortError')throw error
        lastBaseError=error
      }
    }
  }
  if(!best)throw lastBaseError||new Error('IronNest no encontró una combinación válida de figuras completas.')

  // Grow certified kits before trying to rearrange them: complete figure count
  // is the main objective, not gap or pretty-looking negative space.
  const growthLimit=Math.min(Number(maxGrowth)||16,ordered.length)

  // A real private 18-kit / 36-part batch was certified in one bounded backend
  // search. Avoid six serial 11->12->...->18 requests when the same complete
  // batch can be verified in one call. Only for opt-in compact experimentation,
  // after the ten-kit certified baseline is already preserved.
  // A failed direct attempt never discards the certified baseline and the
  // ordinary incremental growth strategy remains available.
  if(optimizationMode==='compact'&&baseTarget===10&&growthLimit>=18&&
     ordered.length>=18&&best.selectedKits.length>=10){
    const remaining=MAX_TOTAL_SOLVE_MS-(Date.now()-startedOverall)
    if(remaining>=145000){
      const chosen=[...best.selectedKits],ids=new Set(chosen.map(k=>String(k.kitId)))
      for(const kit of ordered){
        if(chosen.length>=18)break
        if(!ids.has(String(kit.kitId))){chosen.push(kit);ids.add(String(kit.kitId))}
      }
      try{
        const direct=await solveBatch(chosen,'salto directo experimental a 18 completas',Math.min(90000,remaining-120000))
        if(direct.selectedKits.length>best.selectedKits.length)best=direct
      }catch(error){
        if(isIronNestTransientError(error)||error?.name==='AbortError')throw error
        onProgress?.({stage:'IronNest · 18 no entraron; conservando la mejor placa y probando crecimiento gradual…',
                      completeFigures:best.selectedKits.length})
      }
    }
  }
  const growCertified=async(initial,reserveForAnotherBaseMs=0)=>{
    let current=initial
    let selectedIds=new Set(current.selectedKits.map(k=>String(k.kitId)))
    while(current.selectedKits.length<growthLimit&&Date.now()-startedOverall<MAX_TOTAL_SOLVE_MS){
      const reserve=current.selectedKits.length===10?reserveForAnotherBaseMs:0
      const timeLeft=MAX_TOTAL_SOLVE_MS-(Date.now()-startedOverall)-reserve
      if(timeLeft<15000)break
      const extras=ordered.filter(k=>!selectedIds.has(String(k.kitId)))
      if(!extras.length)break
      const compactExtras=[...extras].sort((a,b)=>kitAreaScore(a)-kitAreaScore(b)||kitPriority(a)-kitPriority(b))
      const candidates=[],seen=new Set()
      for(const extra of (optimizationMode==='compact'?[...extras.slice(0,2),...compactExtras.slice(0,12),...extras.slice(0,6)]:[...extras.slice(0,4),...compactExtras.slice(0,8)])){
        const id=String(extra.kitId);if(seen.has(id))continue
        seen.add(id);candidates.push(extra)
      }
      let grown=null
      for(const extra of candidates){
        const remaining=MAX_TOTAL_SOLVE_MS-(Date.now()-startedOverall)-reserve
        if(remaining<15000)break
        try{
          grown=await solveBatch([...current.selectedKits,extra],`probando crecimiento a ${current.selectedKits.length+1}`,Math.min(180000,remaining))
          break
        }catch(error){
          // The backend may still be running on transport failures. Resume by
          // job ID; never start an extra job just because the network timed out.
          if(isIronNestTransientError(error)||error?.name==='AbortError')throw error
        }
      }
      if(!grown)break
      current=grown
      selectedIds=new Set(current.selectedKits.map(k=>String(k.kitId)))
      // Preserve a larger certified set immediately. A later network error
      // must not erase a verified improvement from the active-job fallback.
      if(current.selectedKits.length>best.selectedKits.length)best=current
    }
    return current
  }
  const initialBest=best
  best=await growCertified(best,optimizationMode==='compact'&&baseTarget===10?160000:0)

  // Only if growth from ten stalls, try up to TWO different ten-kit bases.
  // Each trial is certified in full, then allowed to grow to eleven or more.
  // The already certified incumbent survives any ordinary layout failure.
  // We cannot guarantee that the second base is more compact; only accept it
  // when it has MORE complete kits, or equal kits and preserves urgent orders
  // while using less width. This experiment runs only in opt-in compact mode.
  const firstUrgent=new Set(ordered.slice(0,Math.min(4,baseTarget)).map(k=>String(k.kitId)))
  const urgentCoverage=result=>result.selectedKits.filter(k=>firstUrgent.has(String(k.kitId))).length
  const betterCertified=(candidate,incumbent)=>{
    if(candidate.selectedKits.length!==incumbent.selectedKits.length)
      return candidate.selectedKits.length>incumbent.selectedKits.length
    if(urgentCoverage(candidate)!==urgentCoverage(incumbent))
      return urgentCoverage(candidate)>urgentCoverage(incumbent)
    const a=Number(candidate.usedWidthMm),b=Number(incumbent.usedWidthMm)
    return Number.isFinite(a)&&Number.isFinite(b)&&a>0&&b>0&&a+2.5<b
  }
  if(optimizationMode==='compact'&&baseTarget===10&&growthLimit>10&&
     best.selectedKits.length===10&&Date.now()-startedOverall<MAX_TOTAL_SOLVE_MS-80000){
    const originalKey=[...initialBest.selectedKits].map(k=>String(k.kitId)).sort().join('|')
    let attempts=0
    for(const variant of baseVariants){
      if(attempts>=2||best.selectedKits.length>10)break
      if(variant.key===originalKey)continue
      const remaining=MAX_TOTAL_SOLVE_MS-(Date.now()-startedOverall)
      if(remaining<80000)break
      attempts++
      try{
        const candidate=await solveBatch(variant.kits,`alternativa de base compacta ${attempts}`,Math.min(135000,remaining-15000))
        const grown=await growCertified(candidate,0)
        if(betterCertified(grown,best))best=grown
      }catch(error){
        if(isIronNestTransientError(error)||error?.name==='AbortError')throw error
      }
    }
  }
  return {...best,requestedComplete:baseTarget,fallbackUsed:best.selectedKits.length<baseTarget}
}
