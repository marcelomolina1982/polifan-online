import React,{useEffect,useMemo,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {supabase} from './supabase'
import Login from './pages/Login'
import {loadV2Sections} from './lib/v2Data'
import {libraryIndex,pendingUnits,buildIndustrialKits,composeIndustrialSvg} from './pages/MotorDefinitivo'
import {buildIronNestPayload} from './lib/ironnestLab'
import {readProgressiveTrial} from './lib/ironnestProgressiveTrial'
import {
  selectTrialKits,trialModelSummary,TRIAL_COUNT_OPTIONS,TRIAL_MAX_ELAPSED_MS,
  isPackingFailureResponse,isCertifiedTrialResult
} from './lib/ironnestTrialSelection'
import {
  PROGRESSIVE_START_KITS,PROGRESSIVE_RESERVE_MS,orderedGrowthCandidates,
  deferredTrialKits,shouldTryProgressiveGrowth,isBetterCertifiedTrial
} from './lib/ironnestTrialProgression'
import './styles.css'
import './ironnest-prueba.css'

const NEEDED=['orders','movements','stockMin','figures','cutBatches','svgLibrary']
const MAX_SECONDS=TRIAL_MAX_ELAPSED_MS/1000
const STAGING_HOST='polifan-motor-1230-bench-v2.onrender.com'

function safeEngine(text){
  let url
  try{url=new URL(String(text||'').trim())}
  catch{throw new Error('No hay una dirección de motor de pruebas válida.')}
  const local=['127.0.0.1','localhost'].includes(url.hostname)
  if(!local && (url.protocol!=='https:' || url.hostname!==STAGING_HOST)){
    throw new Error('Por seguridad, este ensayo solamente admite el motor de pruebas separado o uno local. Se bloqueó producción.')
  }
  if(local && url.protocol!=='http:' && url.protocol!=='https:'){
    throw new Error('El motor local debe usar HTTP o HTTPS.')
  }
  if(url.username||url.password||url.search||url.hash){
    throw new Error('La dirección del motor no debe incluir claves ni parámetros.')
  }
  return url.origin
}

function certify(result,kits){return isCertifiedTrialResult(result,kits)}

async function startTest(base,mode,kits,onProgress,{maxWaitMs=TRIAL_MAX_ELAPSED_MS,incumbentPlacements=null,progressiveBudget=null}={}){
  const start=Date.now()
  const payload=buildIronNestPayload(kits,{optimizationMode:mode})
  if(Array.isArray(incumbentPlacements)&&incumbentPlacements.length){
    payload.incumbentPlacements=incumbentPlacements
    if(progressiveBudget!==null){
      Object.assign(payload,{compareGrowthOnly:true,progressiveSearch:true,retryProfiles:true,fullRepackSearch:true,balancedSelection:true,sectorSearch:true,diagonalSearch:true,targetComplete:kits.length,budgetSeconds:progressiveBudget})
    }else payload.incrementalOnly=true
  }
  const resp=await fetch(base+'/ironnest/solve-start',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(payload)
  })
  const started=await resp.json()
  if(resp.status!==202||!started.ok||!started.jobId){
    const error=new Error(started.error||'No se pudo iniciar el cálculo.')
    error.packingFailure=isPackingFailureResponse(resp.status,started)
    throw error
  }
  while(Date.now()-start<maxWaitMs){
    await new Promise(resolve=>setTimeout(resolve,2000))
    const statusResp=await fetch(base+'/ironnest/solve-status?id='+encodeURIComponent(started.jobId))
    const status=await statusResp.json()
    onProgress('Trabajo '+started.jobId+' · '+(status.status||'calculando')+' · '+Math.round((Date.now()-start)/1000)+' s')
    if(statusResp.status===202)continue
    if(!status.ok||!status.result?.ok){
      const error=new Error(status.result?.error||status.error||'No se obtuvo una placa completa.')
      error.packingFailure=isPackingFailureResponse(statusResp.status,status)
      throw error
    }
    return {...status.result,jobId:started.jobId,elapsedWallSeconds:Math.round((Date.now()-start)/1000)}
  }
  throw new Error('El cálculo de ensayo superó el tiempo permitido. No se registró ningún corte.')
}

function LocalPreview({svgText,mode}){
  const [url,setUrl]=useState('')
  useEffect(()=>{
    if(!svgText){setUrl('');return}
    const next=URL.createObjectURL(new Blob([svgText],{type:'image/svg+xml'}))
    setUrl(next)
    return ()=>URL.revokeObjectURL(next)
  },[svgText])
  return <div className="prueba-svg">
    {url?<img src={url} alt={'Vista previa del modo '+mode+' · SOLO PRUEBA, NO CORTAR'}/>:<p>Sin distribución certificada todavía.</p>}
    <strong>SOLO PRUEBA — NO CORTAR</strong>
  </div>
}

function Trial(){
  const [session,setSession]=useState(null),[ready,setReady]=useState(false)
  const [db,setDb]=useState(null),[loadError,setLoadError]=useState('')
  const [engine,setEngine]=useState(import.meta.env.VITE_IRONNEST_STAGING_URL||'')
  const [count,setCount]=useState(12),[selectionMode,setSelectionMode]=useState('variety'),[running,setRunning]=useState('')
  const [progress,setProgress]=useState(''),[results,setResults]=useState({})
  const [budget,setBudget]=useState(60)
  useEffect(()=>{
    let live=true
    supabase.auth.getSession().then(({data,error})=>{
      if(live){setSession(data?.session||null);setReady(true);if(error)setLoadError(error.message)}
    }).catch(error=>{if(live){setReady(true);setLoadError(String(error.message||error))}})
    const {data:{subscription}}=supabase.auth.onAuthStateChange((_,next)=>{
      if(live){setSession(next);setReady(true)}
    })
    return ()=>{live=false;subscription.unsubscribe()}
  },[])
  useEffect(()=>{
    if(!session){setDb(null);return}
    let live=true
    setLoadError('')
    loadV2Sections(NEEDED).then(({data})=>{if(live)setDb(data)})
      .catch(error=>{if(live)setLoadError(error.message||String(error))})
    return ()=>{live=false}
  },[session?.user?.id])
  const candidate=useMemo(()=>{
    if(!db)return {all:[],missing:[]}
    const rows=pendingUnits(db,libraryIndex(db))
    return {all:rows.units.filter(unit=>Array.isArray(unit.components)&&unit.components.length===2),missing:rows.missing}
  },[db])
  // Select from the COMPLETE queue first: a huge Mate Yuyero order must never
  // hide later figure models behind the old 120-unit SVG parsing cap.
  const selectedUnits=useMemo(()=>selectTrialKits(candidate.all,count,selectionMode),[candidate,count,selectionMode])
  const selected=useMemo(()=>buildIndustrialKits(selectedUnits,selectedUnits.length).kits,[selectedUnits])
  const readyToRun=Boolean(session&&db&&selected.length===count&&!running)
  const summary=useMemo(()=>
    trialModelSummary(selected).map(({figure,qty})=>figure+' ×'+qty).join(' · ')
  ,[selected])
  const deferred=useMemo(()=>{
    const chosen=new Set(selectedUnits)
    return candidate.all.filter(unit=>!chosen.has(unit))
  },[candidate,selectedUnits])
  const deferredSummary=useMemo(()=>
    trialModelSummary(deferred).slice(0,6).map(({figure,qty})=>figure+' ×'+qty).join(' · ')
  ,[deferred])

  async function run(mode){
    if(!readyToRun)return
    let base
    try{base=safeEngine(engine)}catch(error){setProgress(error.message);return}
    const requested=selected.length
    const solveMode=mode==='progressive'?'fast':mode
    const startedAt=Date.now()
    setRunning(mode)
    setResults(old=>({...old,[mode]:null}))
    const notes=[]
    let best=null
    const updateBest=result=>{
      if(isBetterCertifiedTrial(result,best)){
        best=result
        setResults(old=>({...old,[mode]:best}))
      }
    }
    const tryBatch=async(batch,label,incumbent=null)=>{
      const remainingMs=TRIAL_MAX_ELAPSED_MS-(Date.now()-startedAt)
      if(remainingMs<10000)throw new Error('Se agotó el tiempo máximo del ensayo.')
      setProgress(label+' · '+batch.length+' figuras completas; se conservará la mejor placa certificada…')
      const r=await startTest(base,solveMode,batch,setProgress,{maxWaitMs:remainingMs,incumbentPlacements:incumbent?.placements||null})
      const checked=certify(r,batch)
      if(!checked.ok)throw new Error(checked.error)
      const partMap=new Map(batch.flatMap(k=>k.parts.map(p=>[String(p.instanceId),p])))
      const svgText=composeIndustrialSvg(r.placements,partMap)
      return {
        status:batch.length===requested?'CERTIFICADO EN ENSAYO':'MEJOR PLACA CERTIFICADA EN ENSAYO',
        certificateOk:true,
        requested,count:batch.length,pieces:r.placements.length,
        selectedKits:batch,placements:r.placements,
        deferredModels:trialModelSummary(deferredTrialKits(selected,batch)),
        gap:checked.gap,width:Number(r.usedWidthMm)||0,
        density:Number(r.geometricOccupancyPct)||0,
        seconds:Number(((Date.now()-startedAt)/1000).toFixed(1)),
        mode,svgText,jobId:r.jobId
      }
    }
    try{
      // A failed giant 15/30-part NFP search must not erase the known feasible
      // 10/20 baseline. First certify ten, THEN try to grow by complete kits.
      const initial=selected.slice(0,Math.min(requested,PROGRESSIVE_START_KITS))
      updateBest(await tryBatch(initial,'Base segura de '+initial.length))
      if(mode==='progressive'&&best.count<requested){
        const remainingMs=TRIAL_MAX_ELAPSED_MS-(Date.now()-startedAt)
        const actualBudget=Math.min(budget,Math.floor((remainingMs-20000)/1000))
        if(actualBudget>=5){
          setProgress('Base certificada de '+best.count+' · explorando perfiles durante hasta '+actualBudget+' segundos…')
          const response=await startTest(base,solveMode,selected,setProgress,{maxWaitMs:remainingMs,incumbentPlacements:best.placements,progressiveBudget:actualBudget})
          const grown=readProgressiveTrial(response,selected,best.selectedKits)
          notes.push(...grown.attempts,'Fin: '+grown.stopReason)
          if(grown.batch.length>best.count){
            const map=new Map(grown.batch.flatMap(k=>k.parts.map(p=>[String(p.instanceId),p])))
            updateBest({...best,count:grown.batch.length,pieces:grown.placements.length,selectedKits:grown.batch,placements:grown.placements,gap:grown.gap,width:grown.width,density:grown.density,svgText:composeIndustrialSvg(grown.placements,map),jobId:response.jobId})
          }
        }else notes.push('Presupuesto restante insuficiente para la búsqueda progresiva.')
      }
      while(mode!=='progressive'&&shouldTryProgressiveGrowth({
        have:best.count,requested,elapsedMs:Date.now()-startedAt,
        budgetMs:TRIAL_MAX_ELAPSED_MS
      })){
        const candidates=orderedGrowthCandidates(selected,best.selectedKits,selectionMode)
        let improved=false
        for(const extra of candidates){
          const remaining=TRIAL_MAX_ELAPSED_MS-(Date.now()-startedAt)
          // On the free staging CPU, two failed NFP searches may take 130s.
          // Never launch one when it could consume the entire remaining
          // budget, obscuring an already certified plate.
          if(remaining<PROGRESSIVE_RESERVE_MS+25000)break
          try{
            const grown=await tryBatch([...best.selectedKits,extra],
              'Buscando lugar para '+String(extra.figure||'una figura')+' como figura '+(best.count+1),best)
            if(isBetterCertifiedTrial(grown,best)){
              updateBest(grown)
              improved=true
              notes.push('Entró '+String(extra.figure||'una figura')+'; ahora '+best.count+' completas.')
              break
            }
          }catch(error){
            notes.push('No se pudo agregar '+String(extra.figure||'figura')+': '+error.message)
            setProgress('Conservamos '+best.count+' completas. '+String(extra.figure||'Figura')+' no obtuvo una placa certificada; tiempo restante '+Math.max(0,Math.round((TRIAL_MAX_ELAPSED_MS-(Date.now()-startedAt))/1000))+' s.')
            // Unavailable network/server errors must not provoke extra calls.
            if(!error.packingFailure)break
          }
        }
        if(!improved)break
      }
      const deferredKits=deferredTrialKits(selected,best.selectedKits)
      const final={...best,
        status:best.count===requested?'CERTIFICADO EN ENSAYO':'MEJOR PLACA CERTIFICADA EN ENSAYO',
        seconds:Number(((Date.now()-startedAt)/1000).toFixed(1)),
        deferredModels:trialModelSummary(deferredKits),
        attempts:notes.slice(-5)}
      setResults(old=>({...old,[mode]:final}))
      setProgress(best.count===requested
        ?'¡Se certificaron las '+requested+' figuras completas!'
        :'Se solicitaron '+requested+' figuras y quedaron certificadas '+best.count+'. Las otras '+deferredKits.length+' siguen pendientes. No se registró ningún corte.')
    }catch(error){
      // No partial/non-certified candidate is ever shown as successful.
      if(best){
        const deferredKits=deferredTrialKits(selected,best.selectedKits)
        setResults(old=>({...old,[mode]:{...best,status:'MEJOR PLACA CERTIFICADA EN ENSAYO',
          deferredModels:trialModelSummary(deferredKits),attempts:notes.slice(-5)}}))
        setProgress('Se conserva la placa certificada de '+best.count+' figuras. No se registró ningún corte.')
      }else{
        setResults(old=>({...old,[mode]:{status:'NO CERTIFICADO',requested,error:error.message,mode}}))
        setProgress('No se obtuvo una base certificada; no se registró ningún corte.')
      }
    }finally{setRunning('')}
  }

  if(!ready)return <div className="prueba-shell"><h2>Ingresando al banco de pruebas…</h2></div>
  if(!session)return <><div className="prueba-banner">BANCO DE PRUEBAS · Sin registro de cortes ni cambios de inventario</div><Login/></>
  return <main className="prueba-shell">
    <div className="prueba-banner">ENSAYO AISLADO — NO CORTAR — NO MODIFICA SUPABASE</div>
    <header className="prueba-head">
      <div><p>Tu Vida En Tinta · Motor IronNest</p><h1>Comparador Rápido / Compacto / Progresivo</h1><span>Las dos estrategias reciben exactamente los mismos SVG y las mismas prioridades.</span></div>
      <button className="ghost" onClick={()=>supabase.auth.signOut()}>Salir</button>
    </header>
    {loadError&&<p className="prueba-error">{loadError}</p>}
    {!db?<p>Cargando pedidos, existencias y biblioteca SVG en modo lectura…</p>:<>
      <section className="prueba-controls">
        <div><strong>{candidate.all.length}</strong><small>Figuras completas disponibles para prueba</small></div>
        <div><strong>{selected.length}</strong><small>Figuras del mismo lote comparado</small></div>
        <div><strong>3 mm</strong><small>Separación mínima obligatoria</small></div>
        <label>Número de figuras del ensayo
          <select value={count} disabled={!!running} onChange={e=>{setCount(Number(e.target.value));setResults({})}}>
            {TRIAL_COUNT_OPTIONS.map(n=><option key={n} value={n}>{n} figuras / {n*2} piezas</option>)}
          </select>
        </label>
        <label>Cómo elegir las figuras
          <select value={selectionMode} disabled={!!running} onChange={e=>{setSelectionMode(['priority','capacity','variety'].includes(e.target.value)?e.target.value:'variety');setResults({})}}>
            <option value="variety">Más variedad · alternar modelos</option>
            <option value="capacity">Mayor capacidad · hasta 2 por modelo</option>
            <option value="priority">Prioridad · según pedidos</option>
          </select>
        </label>
      </section>
      <p className="prueba-note">{selectionMode==='priority'
        ?'Prioridad: respeta el orden de entrega de las unidades pendientes. Un pedido grande de mates puede dominar la placa.'
        :selectionMode==='capacity'
          ?'Mayor capacidad: parte de 10 modelos variados y después intenta figuras pequeñas de toda la cola, admitiendo hasta dos por modelo cuando alcanza. No respeta el orden de entrega y NO es una orden de corte.'
          :'Variedad: alterna modelos de toda la cola pendiente, incluso si hay más de 120 unidades de un mismo modelo. Puede postergar unidades de pedidos prioritarios; NO es una orden de corte.'} Ninguna acción registra cortes ni descuenta stock.</p>
      <p className="prueba-note">Para 11 o más figuras, el ensayo certifica primero 10 y luego intenta agregar figuras completas sin perder la última placa válida. Si queda en 10, <b>no significa que las demás entraron</b>. Cada intento sigue limitado en tiempo.</p>
      <p className="prueba-selection"><b>Seleccionadas:</b> {summary||'No se encontraron figuras compatibles con base y tapa.'}</p>
      <p className="prueba-selection"><b>Pendientes fuera de esta prueba:</b> {deferred.length} figuras {deferredSummary?'· '+deferredSummary:''}</p>
      <section className="prueba-engine">
        <label>Motor separado de pruebas (nunca producción)
          <input value={engine} disabled={!!running} onChange={e=>setEngine(e.target.value)} placeholder="https://polifan-motor-1230-bench-v2.onrender.com o http://localhost:5055"/>
        </label>
        <small>Si todavía no hay motor de prueba disponible, la generación queda bloqueada. Esta pantalla jamás utiliza el motor de producción.</small>
      </section>
      <label>Presupuesto de búsqueda progresiva (después de certificar la base)
        <select value={budget} disabled={!!running} onChange={e=>{setBudget(Number(e.target.value));setResults(old=>({...old,progressive:null}))}}>
          {[30,60,90].map(n=><option key={n} value={n}>{n} segundos</option>)}
        </select>
      </label>
      <section className="prueba-actions">
        <button className="primary" disabled={!readyToRun} onClick={()=>run('fast')}>{running==='fast'?'Calculando Rápido…':'Probar Rápido'}</button>
        <button className="primary" disabled={!readyToRun} onClick={()=>run('compact')}>{running==='compact'?'Calculando Compacto…':'Probar Compacto'}</button>
        <button className="primary" disabled={!readyToRun} onClick={()=>run('progressive')}>{running==='progressive'?'Calculando Progresivo…':'Probar Progresivo'}</button>
      </section>
      {progress&&<p className="prueba-note">{progress}</p>}
      <div className="prueba-columns">{['fast','compact','progressive'].map(mode=>{
        const result=results[mode]
        return <article key={mode} className="prueba-result">
          <h2>{mode==='fast'?'Rápido':mode==='compact'?'Compacto':'Progresivo'}</h2>
          {result?<><h3>{result.status}</h3>{result.error?<p className="prueba-error">{result.error}</p>:<>
            <p><b>{result.count} figuras / {result.pieces} piezas</b> · {result.seconds} s</p>
            {result.count<result.requested&&<p className="prueba-error"><b>Pediste {result.requested}, se certificaron solamente {result.count}.</b> Las otras {result.requested-result.count} siguen pendientes. Esto NO es una placa de {result.requested} figuras. {result.deferredModels?.map(x=>x.figure+' ×'+x.qty).join(' · ')}</p>}
            <p>Gap {result.gap.toFixed(3)} mm · ancho {result.width.toFixed(1)} mm · ocupación {result.density.toFixed(1)}%</p>
            {result.attempts?.length>0&&<p className="prueba-note"><b>Intentos:</b> {result.attempts.join(' · ')}</p>}
            <LocalPreview svgText={result.svgText} mode={mode}/>
          </>}</>:<p>Este modo todavía no se probó.</p>}
        </article>
      })}</div>
    </>}
    <footer>No existen botones de registro, alta de stock ni actualización de pedidos en este banco de pruebas.</footer>
  </main>
}

createRoot(document.getElementById('root')).render(<React.StrictMode><Trial/></React.StrictMode>)
