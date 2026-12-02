import React,{useEffect,useMemo,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {supabase} from './supabase'
import Login from './pages/Login'
import {loadV2Sections} from './lib/v2Data'
import {libraryIndex,pendingUnits,buildIndustrialKits,composeIndustrialSvg} from './pages/MotorDefinitivo'
import {buildIronNestPayload} from './lib/ironnestLab'
import './styles.css'
import './ironnest-prueba.css'

const NEEDED=['orders','movements','stockMin','figures','cutBatches','svgLibrary']
const MAX_SECONDS=270
const STAGING_HOST='polifan-ironnest-compact-staging.onrender.com'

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

function certify(result,kits){
  const required=new Map()
  for(const kit of kits){
    if(!Array.isArray(kit.parts)||kit.parts.length!==2)return {ok:false,error:'Se requiere base y tapa completas en cada figura.'}
    for(const part of kit.parts){
      if(required.has(part.instanceId))return {ok:false,error:'Hay identificadores de piezas repetidos.'}
      required.set(part.instanceId,String(kit.kitId))
    }
  }
  const pieces=result?.placements||[],ids=new Set()
  if(result?.ok!==true||result?.layoutValidation?.ok!==true||pieces.length!==required.size){
    return {ok:false,error:'El motor no certificó todas las piezas.'}
  }
  for(const p of pieces){
    const id=String(p.instanceId||'')
    if(ids.has(id)||required.get(id)!==String(p.kitId||''))return {ok:false,error:'Una pieza está ausente, repetida o pertenece a otra figura.'}
    ids.add(id)
  }
  const c=result.layoutValidation
  const gap=Number(c.minimumMeasuredGapMm)
  const conflicts=Number(c.conflicts??c.collisionCount??0)
  const outside=(c.outsidePlate||[]).length+(c.strictOutsidePlate||[]).length
  if(!Number.isFinite(gap)||gap<3||conflicts!==0||outside!==0)return {ok:false,error:'El resultado no cumple los 3 mm, las colisiones o los límites de la placa.'}
  return {ok:true,gap,conflicts,outside}
}

async function startTest(base,mode,kits,onProgress){
  const start=Date.now()
  const resp=await fetch(base+'/ironnest/solve-start',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(buildIronNestPayload(kits,{optimizationMode:mode}))
  })
  const started=await resp.json()
  if(resp.status!==202||!started.ok||!started.jobId)throw new Error(started.error||'No se pudo iniciar el cálculo.')
  while((Date.now()-start)/1000<MAX_SECONDS){
    await new Promise(resolve=>setTimeout(resolve,2000))
    const statusResp=await fetch(base+'/ironnest/solve-status?id='+encodeURIComponent(started.jobId))
    const status=await statusResp.json()
    onProgress('Trabajo '+started.jobId+' · '+(status.status||'calculando')+' · '+Math.round((Date.now()-start)/1000)+' s')
    if(statusResp.status===202)continue
    if(!status.ok||!status.result?.ok)throw new Error(status.result?.error||status.error||'No se obtuvo una placa completa.')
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
  const [count,setCount]=useState(16),[running,setRunning]=useState('')
  const [progress,setProgress]=useState(''),[results,setResults]=useState({})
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
    return {all:buildIndustrialKits(rows.units,120).kits.filter(k=>k.parts.length===2),missing:rows.missing}
  },[db])
  const selected=useMemo(()=>candidate.all.slice(0,count),[candidate,count])
  const readyToRun=Boolean(session&&db&&selected.length===count&&!running)
  const summary=useMemo(()=>{
    const groups=new Map()
    for(const k of selected)groups.set(k.figure,(groups.get(k.figure)||0)+1)
    return [...groups.entries()].map(([name,n])=>name+' ×'+n).join(' · ')
  },[selected])

  async function run(mode){
    if(!readyToRun)return
    let base
    try{base=safeEngine(engine)}catch(error){setProgress(error.message);return}
    setRunning(mode);setProgress('Preparando '+count+' figuras completas, sin registrar cortes…')
    try{
      const r=await startTest(base,mode,selected,setProgress)
      const checked=certify(r,selected)
      if(!checked.ok)throw new Error(checked.error)
      const partMap=new Map(selected.flatMap(k=>k.parts.map(p=>[String(p.instanceId),p])))
      const svgText=composeIndustrialSvg(r.placements,partMap)
      setResults(old=>({...old,[mode]:{
        status:'CERTIFICADO EN ENSAYO',count:selected.length,pieces:r.placements.length,
        gap:checked.gap,width:Number(r.usedWidthMm)||0,
        density:Number(r.geometricOccupancyPct)||0,
        seconds:r.elapsedWallSeconds,mode,
        svgText,jobId:r.jobId
      }}))
      setProgress('Prueba '+mode+' terminada: '+selected.length+' figuras completas, sin registrar cortes.')
    }catch(error){
      setResults(old=>({...old,[mode]:{status:'NO CERTIFICADO',error:error.message,mode}}))
      setProgress('El cálculo no generó una placa válida. No se modificó producción.')
    }finally{setRunning('')}
  }

  if(!ready)return <div className="prueba-shell"><h2>Ingresando al banco de pruebas…</h2></div>
  if(!session)return <><div className="prueba-banner">BANCO DE PRUEBAS · Sin registro de cortes ni cambios de inventario</div><Login/></>
  return <main className="prueba-shell">
    <div className="prueba-banner">ENSAYO AISLADO — NO CORTAR — NO MODIFICA SUPABASE</div>
    <header className="prueba-head">
      <div><p>Tu Vida En Tinta · Motor IronNest</p><h1>Comparador Rápido / Compacto</h1><span>Las dos estrategias reciben exactamente los mismos SVG y las mismas prioridades.</span></div>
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
            {[10,12,15,16,17,18].map(n=><option key={n} value={n}>{n} figuras / {n*2} piezas</option>)}
          </select>
        </label>
      </section>
      <p className="prueba-note">Este conjunto se toma de las figuras pendientes con base y tapa, ordenadas por la prioridad actual. No se registra ningún pedido ni se descuenta stock.</p>
      <p className="prueba-selection">{summary||'No se encontraron figuras compatibles con base y tapa.'}</p>
      <section className="prueba-engine">
        <label>Motor separado de pruebas (nunca producción)
          <input value={engine} disabled={!!running} onChange={e=>setEngine(e.target.value)} placeholder="https://polifan-ironnest-compact-staging.onrender.com o http://localhost:5055"/>
        </label>
        <small>Si todavía no hay motor de prueba disponible, la generación queda bloqueada. Esta pantalla jamás utiliza el motor de producción.</small>
      </section>
      <section className="prueba-actions">
        <button className="primary" disabled={!readyToRun} onClick={()=>run('fast')}>{running==='fast'?'Calculando Rápido…':'Probar Rápido'}</button>
        <button className="primary" disabled={!readyToRun} onClick={()=>run('compact')}>{running==='compact'?'Calculando Compacto…':'Probar Compacto'}</button>
      </section>
      {progress&&<p className="prueba-note">{progress}</p>}
      <div className="prueba-columns">{['fast','compact'].map(mode=>{
        const result=results[mode]
        return <article key={mode} className="prueba-result">
          <h2>{mode==='fast'?'Rápido':'Compacto'}</h2>
          {result?<><h3>{result.status}</h3>{result.error?<p className="prueba-error">{result.error}</p>:<>
            <p><b>{result.count} figuras / {result.pieces} piezas</b> · {result.seconds} s</p>
            <p>Gap {result.gap.toFixed(3)} mm · ancho {result.width.toFixed(1)} mm · ocupación {result.density.toFixed(1)}%</p>
            <LocalPreview svgText={result.svgText} mode={mode}/>
          </>}</>:<p>Este modo todavía no se probó.</p>}
        </article>
      })}</div>
    </>}
    <footer>No existen botones de registro, alta de stock ni actualización de pedidos en este banco de pruebas.</footer>
  </main>
}

createRoot(document.getElementById('root')).render(<React.StrictMode><Trial/></React.StrictMode>)
