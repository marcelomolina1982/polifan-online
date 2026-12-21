const DEFAULT_IRONNEST_LAB_URL='https://polifan-ironnest-hardbound-lab.onrender.com'

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const STATUS_FETCH_TIMEOUT_MS=20000
const MAX_KNOWN_JOB_WAIT_MS=20*60*1000
const TRANSIENT_HTTP_CODES=[408,425,429,500,502,503,504]
async function fetchStatus(url,signal){
  const controller=new AbortController()
  const timeout=setTimeout(()=>controller.abort(),STATUS_FETCH_TIMEOUT_MS)
  const abort=()=>controller.abort()
  signal?.addEventListener('abort',abort,{once:true})
  try{return await fetch(url,{signal:controller.signal})}
  catch(error){if(controller.signal.aborted&&!signal?.aborted)throw new Error('IronNest no respondió al consultar el estado durante 20 segundos. El trabajo se conserva para recuperarlo.');throw error}
  finally{clearTimeout(timeout);signal?.removeEventListener('abort',abort)}
}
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
    if(TRANSIENT_HTTP_CODES.includes(Number(response.status)))throw new Error(`IronNest devolvio una respuesta transitoria (${response.status})`)
    throw new Error(`IronNest devolvio una respuesta invalida (${response.status})`)
  }
}

// Retry the status GET only, never the POST that creates a job. A slow or
// disconnected response is not evidence that a live packing attempt failed.
async function pollKnownIronNestJob(jobId,{base,pollMs=1500,startedAt,timeoutMs,softTimeoutMs=timeoutMs,signal,onProgress}){
  const start=Number(startedAt||Date.now())
  let consecutiveFailures=0,lastTransient=null
  while(Date.now()-start<timeoutMs){
    if(signal?.aborted)throw new DOMException('Operacion cancelada','AbortError')
    let response,status
    try{
      response=await fetchStatus(`${base}/ironnest/solve-status?id=${encodeURIComponent(jobId)}`,signal)
      if(TRANSIENT_HTTP_CODES.includes(Number(response.status)))throw new Error(`IronNest devolvio una respuesta transitoria (${response.status})`)
      try{status=await readJson(response)}catch(error){
        if(response.ok)throw new Error('IronNest devolvio una respuesta transitoria (502): estado ilegible')
        throw error
      }
      if(response.ok&&(!status||typeof status!=='object'))throw new Error('IronNest devolvio una respuesta transitoria (502): estado ilegible')
      consecutiveFailures=0;lastTransient=null
    }catch(error){
      if(signal?.aborted||!isIronNestTransientError(error))throw error
      lastTransient=error
      consecutiveFailures++
      onProgress?.({stage:'IronNest · reconectando automáticamente con el mismo trabajo…',elapsed:(Date.now()-start)/1000})
      await sleep(Math.min(15000,pollMs*2**Math.min(consecutiveFailures,4)))
      continue
    }
    const elapsed=(Date.now()-start)/1000
    if(response.status===202){
      onProgress?.({stage:Date.now()-start>=softTimeoutMs?'IronNest · el cálculo sigue activo; esperando resultado…':`IronNest · ${status.status||'calculando'}…`,percent:Math.min(92,8+elapsed/2),elapsed})
      await sleep(pollMs)
      continue
    }
    if(!response.ok||!status?.ok||!status?.result?.ok){
      const error=new Error(status?.result?.error||status?.error||`IronNest rechazo el lote (${response.status}).`)
      // Only a completed solver response can authorize a smaller replacement.
      if(response.ok&&status?.status==='error'&&status?.jobId===jobId&&status?.result?.ok===false&&
        /^IronNest (?:super[oó]|excedió el límite duro de) \d+(?:\.\d+)? segundos\.?$/i.test(error.message.trim())){
        error.code='IRONNEST_SOLVER_TIMEOUT'
      }
      throw error
    }
    onProgress?.({stage:'IronNest · geometría validada',percent:100,elapsed,minimumGapMm:status.result.layoutValidation?.minimumMeasuredGapMm})
    return {...status.result,jobId,labUrl:base}
  }
  // The job might still be running. Preserve its identifier; do not submit a
  // replacement based only on a local polling deadline.
  throw new Error(`IronNest laboratorio supero ${Math.round(timeoutMs/1000)} segundos${lastTransient?': '+lastTransient.message:''}. El mismo trabajo sigue disponible para consultar.`)
}

export async function resumeIronNestLabJob(jobId,{pollMs=1500,timeoutMs=900000,startedAt=Date.now(),signal,onProgress}={}){
  if(!jobId)throw new Error('Falta el identificador del trabajo IronNest.')
  return pollKnownIronNestJob(jobId,{base:ironNestLabUrl(),pollMs,startedAt,timeoutMs,signal,onProgress})
}

export async function solveWithIronNestLab(kits,{
  optimizationMode='fast',
  pollMs=1500,
  timeoutMs=900000,
  hardTimeoutMs=MAX_KNOWN_JOB_WAIT_MS,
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
  return pollKnownIronNestJob(jobId,{base,pollMs,startedAt:start,timeoutMs:Math.max(timeoutMs,hardTimeoutMs),softTimeoutMs:timeoutMs,signal,onProgress})
}


function completeKitPieceCount(kits){
  return (kits||[]).reduce((sum,k)=>sum+(k.parts?.length||0),0)
}

function kitAreaScore(kit){
  return (kit.parts||[]).reduce((sum,p)=>sum+Number(p.sourceWidthCm??p.sourceWidth??p.widthCm??p.width??0)*Number(p.sourceHeightCm??p.sourceHeight??p.heightCm??p.height??0),0)
}

function kitPriority(k){return Number(k?.priority??999999)}
// Dispatch date is the primary constraint, not a packing preference. Missing
// or malformed dates sort last. Within a date, geometry may choose any kit.
function dispatchDay(k){
  const value=String(k?.date||'').slice(0,10)
  return /^\d{4}-\d{2}-\d{2}$/.test(value)?value:'9999-12-31'
}
function byDispatch(a,b){return dispatchDay(a).localeCompare(dispatchDay(b))}
function byDispatchPriority(a,b){return byDispatch(a,b)||kitPriority(a)-kitPriority(b)}
function byDispatchCompact(a,b){return byDispatch(a,b)||kitAreaScore(a)-kitAreaScore(b)||kitPriority(a)-kitPriority(b)}
function respectsDispatchPrefix(picked,all){
  const ids=new Set(picked.map(k=>String(k.kitId)))
  const remaining=all.filter(k=>!ids.has(String(k.kitId)))
  // A later day may enter only once every eligible kit from earlier days
  // is included. Same-day alternatives remain unrestricted.
  return !remaining.length||!picked.some(k=>dispatchDay(k)>dispatchDay(remaining[0]))
}

// Round-robin among figures of the same dispatch day. This is a preference,
// never a cap: repeated figures remain available when they are the real demand.
function figureGroup(k){return String(k?.figure||k?.kitId||'').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')}
function varietyOrder(kits){
 const days=new Map()
 for(const k of [...kits].sort(byDispatchPriority)){
  const d=dispatchDay(k)
  if(!days.has(d))days.set(d,new Map())
  const groups=days.get(d),f=figureGroup(k)
  if(!groups.has(f))groups.set(f,[])
  groups.get(f).push(k)
 }
 const result=[]
 for(const groups of days.values()){
  const queues=[...groups.values()]
  while(queues.some(q=>q.length)){for(const q of queues){if(q.length)result.push(q.shift())}}
 }
 return result
}
function growthVarietyOrder(extras,selected){
 const counts=new Map()
 for(const k of selected){const f=figureGroup(k);counts.set(f,(counts.get(f)||0)+1)}
 return [...extras].sort((a,b)=>(counts.get(figureGroup(a))||0)-(counts.get(figureGroup(b))||0)||kitPriority(a)-kitPriority(b)||kitAreaScore(a)-kitAreaScore(b))
}

function uniqueKitVariants(kits,target){
  const ordered=[...(kits||[])].sort(byDispatchPriority)
  const variants=[],seen=new Set()
  const push=(label,list)=>{
    const picked=list.slice(0,target)
    if(picked.length!==target||completeKitPieceCount(picked)>60||!respectsDispatchPrefix(picked,ordered))return
    const key=picked.map(k=>k.kitId).sort().join('|')
    if(seen.has(key))return
    seen.add(key);variants.push({key,label,kits:picked})
  }
  push('variedad dentro de cada despacho',varietyOrder(ordered))
  push('prioridad',ordered)
  const urgent=ordered.slice(0,Math.max(target,Math.ceil(target*2.2)))
  push('compactos por despacho',[...urgent].sort(byDispatchCompact))
  push('compactos por fecha',[...ordered].sort(byDispatchCompact))
  const keep=Math.min(Math.max(2,Math.floor(target/3)),target)
  const first=ordered.slice(0,keep),firstIds=new Set(first.map(k=>String(k.kitId)))
  const compactRest=ordered.filter(k=>!firstIds.has(String(k.kitId))).sort(byDispatchCompact)
  push('prioridad + compactos',[...first,...compactRest])
  return variants
}

// Estimate the server's fast shelf pass using physical envelopes only.
// This changes submission order, never coordinates or certification.
function shelfOrder(batch,seed){
  const sizes=batch.map(k=>k.parts.map(p=>[10*p.sourceWidthCm,10*p.sourceHeightCm,p.allowRotate!==false]))
  if(sizes.flat().some(([w,h])=>!(w>0&&h>0))||batch.reduce((s,k)=>s+kitAreaScore(k),0)>123*58)return null
  const ids=batch.map((_,i)=>i)
  for(let trial=0;trial<512;trial++){
    if(trial)for(let i=ids.length-1;i>0;i--){
      seed=(Math.imul(1664525,seed)+1013904223)>>>0
      const j=Math.floor(seed/4294967296*(i+1))
      ;[ids[i],ids[j]]=[ids[j],ids[i]]
    }
    const rows=[]
    let top=3,ok=true
    outer:for(const id of ids)for(const [w,h,rotate] of sizes[id]){
      let placed=false
      for(const row of rows){
        const normal=h<=row.h&&row.x+w<=1227
        const turned=rotate&&w<=row.h&&row.x+h<=1227
        if(normal||turned){row.x+=3+(turned&&(!normal||h<w)?h:w);placed=true;break}
      }
      if(placed)continue
      const turn=rotate&&w<h
      const width=turn?h:w,height=turn?w:h
      if(top+height>577||width>1224){ok=false;break outer}
      rows.push({h:height,x:6+width})
      top+=height+3
    }
    if(ok)return ids.map(i=>batch[i])
  }
  return null
}

function planFullBatches(ordered,count,variants,seed){
  const compact=[...ordered].sort(byDispatchCompact)
  const base=compact.slice(0,count),day=dispatchDay(base.at(-1))
  const score=v=>v.kits.reduce((s,k)=>s+kitAreaScore(k),0)
  const shape=k=>JSON.stringify([figureGroup(k),k.parts.map(p=>[p.role,p.sourceWidthCm,p.sourceHeightCm,p.allowRotate])])
  const seen=new Set(),options=[]
  function add(label,kits){
    const key=kits.map(shape).sort().join('|')
    if(seen.has(key)||completeKitPieceCount(kits)>60||!respectsDispatchPrefix(kits,ordered))return
    seen.add(key)
    options.push({label,kits})
  }
  add('compactos por despacho',base)
  for(const v of variants)add(v.label,v.kits)
  for(let i=count-1;i>=0&&dispatchDay(base[i])===day;i--){
    for(const k of compact.slice(count)){
      if(dispatchDay(k)!==day)break
      const swapped=base.slice()
      swapped[i]=k
      add('intercambio del mismo despacho',swapped)
    }
  }
  options.sort((a,b)=>score(a)-score(b))
  const predicted=[]
  for(const option of options.slice(0,32)){
    const batch=option.kits.map(k=>({...k,parts:[...k.parts].sort((a,b)=>Number(b.role==='tapa')-Number(a.role==='tapa'))}))
    const order=shelfOrder(batch,seed)||(seed!==1777&&shelfOrder(batch,1777))
    if(order){
      option.kits=order
      option.label='distribución por medidas'
      predicted.push(option)
    }else if(seed!==1777)option.kits=[...option.kits].reverse()
  }
  return [...predicted,...options.filter(v=>!predicted.includes(v))]
}

export async function solveCompleteKitsWithIronNestLab(kits,{
  targetComplete=10,
  preferNine=false,
  searchSeed=1777,
  maxGrowth=16,
  optimizationMode='fast',
  signal,
  onProgress,
  onJobStarted,
  pollMs=1500
}={}){
  const ordered=[...(Array.isArray(kits)?kits:[])].sort(byDispatchPriority)
  if(!ordered.length)throw new Error('No hay kits completos para calcular.')

  const startedOverall=Date.now()
  const MAX_TOTAL_SOLVE_MS=8*60*1000
  const MAX_TOTAL_RECOVERY_MS=MAX_KNOWN_JOB_WAIT_MS
  // Reservar tiempo para buscar una base reducida certificada.
  const NINE_FALLBACK_RESERVE_MS=200000
  const MIN_ATTEMPT_MS=25000
  const baseTarget=Math.min(Math.max(1,Number(targetComplete)||10),10,ordered.length)
  let best=null
  const solveBatch=async(batch,label,timeoutMs=150000)=>{
    onProgress?.({stage:`IronNest · ${label} (${batch.length} figuras)…`,percent:5,completeFigures:best?.selectedKits?.length||0})
    const result=await solveWithIronNestLab(batch,{
      optimizationMode,timeoutMs,hardTimeoutMs:Math.max(timeoutMs,MAX_TOTAL_RECOVERY_MS-(Date.now()-startedOverall)),signal,onProgress,pollMs,
      onJobStarted:j=>onJobStarted?.({...j,kitIds:batch.map(k=>k.kitId),fallbackResult:best?{...best,selectedKits:best.selectedKits.map(k=>({kitId:k.kitId}))}:null})
    })
    // Una figura sólo cuenta si se recibió CADA una de sus piezas.
    // Nunca convertir un resultado parcial en una placa certificada.
    const expectedMap=new Map(batch.flatMap(k=>(k.parts||[]).map(p=>[String(p.instanceId),String(k.kitId)])))
    const expected=new Set(expectedMap.keys())
    const received=(result.placements||[]).map(p=>String(p.instanceId||''))
    if(!result.ok||!result.layoutValidation?.ok||received.length!==expected.size||
       new Set(received).size!==expected.size||received.some(id=>!expected.has(id))||
       (result.placements||[]).some(p=>expectedMap.get(String(p.instanceId))!==String(p.kitId)))
      throw new Error(result.error||'IronNest devolvió piezas incompletas o sin certificar.')
    const ids=new Set((result.placements||[]).map(p=>String(p.kitId||'')).filter(Boolean))
    const selected=batch.filter(k=>ids.has(String(k.kitId)))
    if(selected.length!==batch.length)throw new Error(result.error||'IronNest no devolvió el lote completo.')
    return {...result,selectedKits:selected,kitCount:selected.length}
  }

  // If a fully finished solve explicitly reports geometric incompleteness,
  // search a smaller urgent batch. Never start a replacement for a live job,
  // and never relax the date prefix or geometric certificate.
  let lastBaseError=null
  const incompletePlacement=error=>/IronNest acomodo \d+ piezas, pero faltaron \d+|IronNest no devolvió el lote completo/i.test(String(error?.message||''))
  const nineFirst=preferNine&&baseTarget>=9
  const targets=[...new Set([baseTarget,...[9,8,7,6,5,4,3,2,1].filter(n=>n<baseTarget&&(!nineFirst||n>=9))])]
  let priorGeometricFailure=false,solverTimedOut=false
  for(let t=0;t<targets.length&&!best;t++){
    const count=targets[t]
    const variants=uniqueKitVariants(ordered,count)
    if(nineFirst)variants.splice(0,variants.length,...planFullBatches(ordered,count,variants,searchSeed))
    // Reserve time for at least a few smaller attempts, but retain the
    // production solver's normal budget for the first two sizes.
    const reserve=count===10?NINE_FALLBACK_RESERVE_MS:Math.min(NINE_FALLBACK_RESERVE_MS,(targets.length-t-1)*MIN_ATTEMPT_MS)
    let geometricFailure=false, timedOutHere=false
    for(const [variantIndex,variant] of variants.entries()){
      if(nineFirst&&variantIndex>=(count===10?2:4))break
      const normalRemaining=MAX_TOTAL_SOLVE_MS-reserve-(Date.now()-startedOverall)
      // If a slow job *actually* failed geometrically, reserve one attempt
      // at each smaller size within the bounded recovery budget.
      const remaining=normalRemaining>=MIN_ATTEMPT_MS?normalRemaining:
        (t>0&&priorGeometricFailure&&variantIndex===0?MAX_TOTAL_RECOVERY_MS-(Date.now()-startedOverall):0)
      if(remaining<MIN_ATTEMPT_MS)break
      try{
        best=await solveBatch(variant.kits,count===baseTarget?`base productiva · ${variant.label}`:`base alternativa certificada de ${count} · ${variant.label}`,Math.min(135000,remaining))
        break
      }catch(error){
        if(isIronNestTransientError(error)||error?.name==='AbortError')throw error
        if(error.code==='IRONNEST_SOLVER_TIMEOUT'){
          lastBaseError=error
          solverTimedOut=true
          timedOutHere=true
          if(nineFirst&&count===9&&variantIndex+1<Math.min(4,variants.length)){
            onProgress?.({stage:'IronNest · probando otra combinación de 9 del mismo despacho…'})
            continue
          }
          if(count>1&&t+1<targets.length)onProgress?.({stage:`IronNest · se agotó el tiempo para ${count} figuras. Buscando una placa menor…`})
          break
        }
        if(incompletePlacement(error))geometricFailure=true
        lastBaseError=error
      }
    }
    // Missing variants (e.g. the 60-piece cap) also allow a smaller batch.
    // A non-geometric error must not be mistaken for a proof of non-fit.
    if(!best&&variants.length&&!geometricFailure&&!timedOutHere)break
    priorGeometricFailure=priorGeometricFailure||geometricFailure||solverTimedOut
  }
  if(!best&&nineFirst&&(lastBaseError?.code==='IRONNEST_SOLVER_TIMEOUT'||incompletePlacement(lastBaseError))){
    const error=new Error('No se pudo certificar una placa de 9 o más en estos intentos. Podés reintentar o elegir una placa menor.')
    error.code='NINE_UNCONFIRMED'
    throw error
  }
  if(!best)throw lastBaseError||new Error('IronNest no encontró una combinación válida de figuras completas.')

  // Crecer sin perder la base certificada. Un extra que no entra no significa
  // que ningún otro extra entre: probamos varios pendientes y aceptamos el primero
  // compatible. Así evitamos cortar el crecimiento por una sola figura grande.
  let selectedIds=new Set(best.selectedKits.map(k=>String(k.kitId)))
  const growthLimit=Math.min(Number(maxGrowth)||16,ordered.length)
  while(!solverTimedOut&&best.selectedKits.length<growthLimit&&Date.now()-startedOverall<MAX_TOTAL_SOLVE_MS){
    const remaining=ordered.filter(k=>!selectedIds.has(String(k.kitId)))
    if(!remaining.length)break
    // Never jump to a later dispatch day just because a smaller kit fits.
    const earliest=dispatchDay(remaining[0])
    const extras=remaining.filter(k=>dispatchDay(k)===earliest)
    const compactExtras=[...extras].sort(byDispatchCompact)
    const candidates=[],seen=new Set()
    // El solver es heurístico: una combinación que entró en una ejecución puede
    // fallar en otra si llegamos a ella por una base distinta. Antes de abandonar
    // el crecimiento, ampliamos de forma determinística la cartera de extras:
    // prioridad primero y luego compactos. Esto hace mucho menos probable caer de
    // 12 a 11 cuando existe una combinación certificable de 12.
    const varied=growthVarietyOrder(extras,best.selectedKits)
    for(const extra of [...varied.slice(0,4),...extras.slice(0,4),...compactExtras.slice(0,8)]){
      const id=String(extra.kitId); if(seen.has(id))continue
      seen.add(id); candidates.push(extra)
    }
    let grown=null
    for(const extra of candidates){
      if(Date.now()-startedOverall>=MAX_TOTAL_SOLVE_MS)break
      try{
        // El backend puede necesitar más de 60 s aun cuando termina correctamente.
        // Dejamos margen sobre su límite interno y, si este extra falla o agota
        // tiempo, conservamos la base certificada y probamos el siguiente.
        const remaining=MAX_TOTAL_SOLVE_MS-(Date.now()-startedOverall)
        if(remaining<15000)break
        grown=await solveBatch([...best.selectedKits,extra],`probando crecimiento a ${best.selectedKits.length+1}`,Math.min(180000,remaining))
        break
      }catch(error){
        // Si se perdió la comunicación, NO arrancar otro job: ese cálculo puede
        // seguir vivo en el backend. El frontend lo reanudará por su mismo id.
        if(isIronNestTransientError(error)||error?.name==='AbortError')throw error
        if(error.code==='IRONNEST_SOLVER_TIMEOUT')break
      }
    }
    if(!grown)break
    best=grown
    selectedIds=new Set(best.selectedKits.map(k=>String(k.kitId)))
  }
  if(!respectsDispatchPrefix(best.selectedKits,ordered))throw new Error('La placa saltea pedidos con despacho anterior. No se certificó.')
  const unselected=ordered.filter(k=>!selectedIds.has(String(k.kitId)))
  const nextDispatchDate=unselected.length?dispatchDay(unselected[0]):null
  return {...best,requestedComplete:baseTarget,fallbackUsed:best.selectedKits.length<baseTarget,nextDispatchDate:nextDispatchDate==='9999-12-31'?null:nextDispatchDate}
}

