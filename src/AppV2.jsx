import React,{Suspense,lazy,useEffect,useMemo,useRef,useState} from 'react'
import {supabase} from './supabase'
import {emptyState} from './lib/constants'
import {loadV2Sections,loadV2SectionsForSave,patchV2Sections,patchCatalogDelta,pageSections,pageNeedsFullCatalog,resetOperationalPilot,invalidateOperationalPilot,loadRevisions,pageAllowsSlimCatalog} from './lib/v2Data'
import Login from './pages/Login'
import {finishedCutConflict} from './lib/finishedCutGuard.mjs'
import {pilotEnabled,setPilotEnabled} from './lib/operationalTrafficPilot.mjs'
import {shouldCheckOnReturn,changedRevisionKeys} from './lib/focusRevisionNotice.mjs'
import {APP_VERSION_LABEL,APP_UPDATED_AT} from './version'
import {canCheckCatalogCache,loadCatalogNavigation,readCatalogSaveSnapshot} from './lib/catalogNavigationCache.mjs'

const Dashboard=lazy(()=>import('./pages/Dashboard'))
const OrderForm=lazy(()=>import('./pages/OrderForm'))
const Orders=lazy(()=>import('./pages/Orders'))
const OrdersFinance=lazy(()=>import('./pages/OrdersFinance'))
const DispatchPanel=lazy(()=>import('./pages/DispatchPanel'))
const CutList=lazy(()=>import('./pages/CutList'))
const CutBatches=lazy(()=>import('./pages/CutBatches'))
const Stock=lazy(()=>import('./pages/Stock'))
const Clients=lazy(()=>import('./pages/Clients'))
const Monthly=lazy(()=>import('./pages/Monthly'))
const Expenses=lazy(()=>import('./pages/Expenses'))
const Settings=lazy(()=>import('./pages/Settings'))
const CatalogAdmin=lazy(()=>import('./pages/CatalogAdmin'))
const Analytics=lazy(()=>import('./pages/Analytics'))
const WebRequests=lazy(()=>import('./pages/WebRequestsGrouped'))
const CatalogAssistant=lazy(()=>import('./pages/CatalogAssistant'))
const CustomerTrust=lazy(()=>import('./pages/CustomerTrust'))
const ProductionCalendar=lazy(()=>import('./pages/ProductionCalendar'))
const MotorDefinitivo=lazy(()=>import('./pages/MotorDefinitivo'))
const SvgLibrary=lazy(()=>import('./pages/SvgLibrary'))
const OperationsHub=lazy(()=>import('./pages/OperationsHub'))
const CostSettings=lazy(()=>import('./pages/CostSettings'))
const Quotes=lazy(()=>import('./pages/Quotes'))

const V2_CACHE='polifan-v2-section-cache'
const PUBLIC_CATALOG_URL='https://tu-vida-en-tinta-catalogo-v2.vercel.app/'
const stable=value=>{try{return JSON.stringify(value)}catch{return String(value)}}
const changedKeys=(before,after)=>[...new Set([...Object.keys(before||{}),...Object.keys(after||{})])].filter(k=>stable(before?.[k])!==stable(after?.[k]))
const recordSections=new Set(['orders','clients','movements','cutBatches','quotes','incomes','expenses','generatedSheets','customerReviews','customerPhotos','svgLibrary','customerCatalog','catalogCollections'])
const Loading=()=> <div className="v2-boot"><div className="v2-boot-orb"/><b>Preparando tu espacio de trabajo</b><span>Cargando sólo lo necesario…</span></div>
const readCache=()=>{try{return JSON.parse(localStorage.getItem(V2_CACHE)||'{}')}catch{return{}}}
const writeCache=value=>{try{localStorage.setItem(V2_CACHE,JSON.stringify(value))}catch{}}
const withTimeout=(promise,ms,label)=>Promise.race([promise,new Promise((_,reject)=>setTimeout(()=>reject(new Error(label)),ms))])

function mergeArray(base,remote,wanted,key){
  const bm=new Map((base||[]).map(x=>[String(x?.id),x])),rm=new Map((remote||[]).map(x=>[String(x?.id),x])),wm=new Map((wanted||[]).map(x=>[String(x?.id),x]))
  const ids=new Set([...bm.keys(),...wm.keys()]),out=new Map(rm),conflicts=[]
  for(const id of ids){const b=bm.get(id),r=rm.get(id),w=wm.get(id);if(stable(b)===stable(w))continue;if(key==='clients'){if(w===undefined){out.delete(id);continue}out.set(id,{...(r||{}),...(w||{}),id:w?.id||r?.id,createdAt:r?.createdAt||w?.createdAt,updatedAt:w?.updatedAt||r?.updatedAt});continue}if(w===undefined){if(r!==undefined&&stable(r)!==stable(b)){conflicts.push(id);continue}out.delete(id);continue}if(b===undefined){if(r!==undefined&&stable(r)!==stable(w)){conflicts.push(id);continue}out.set(id,w);continue}if(r===undefined){conflicts.push(id);continue}if(stable(r)!==stable(b)&&stable(r)!==stable(w)){conflicts.push(id);continue}out.set(id,w)}
  const order=[...(remote||[]).map(x=>String(x?.id)),...(wanted||[]).map(x=>String(x?.id))]
  return conflicts.length?{ok:false,conflicts}:{ok:true,value:[...new Set(order)].map(id=>out.get(id)).filter(Boolean)}
}
function CatalogAccess(){return <div className="panel v2-catalog-access"><div><small>CATÁLOGO PÚBLICO</small><h3>Compartí el catálogo y medí de dónde llegan los pedidos.</h3></div><button className="primary" onClick={()=>window.open(PUBLIC_CATALOG_URL,'_blank','noopener,noreferrer')}>Abrir catálogo ↗</button></div>}

export default function AppV2(){
  const cached=useMemo(readCache,[]),initial={...emptyState(),...(cached.data||{})}
  const [session,setSession]=useState(null),[authReady,setAuthReady]=useState(false),[db,setDb]=useState(initial),[page,setPage]=useState(()=>sessionStorage.getItem('polifan-current-page')||'dashboard')
  const [loading,setLoading]=useState(true),[pageLoading,setPageLoading]=useState(false),[saving,setSaving]=useState(false),[mobileOpen,setMobileOpen]=useState(false),[editingOrder,setEditingOrder]=useState(null),[loadWarning,setLoadWarning]=useState('')
  const [focusChanges,setFocusChanges]=useState(false)
  const revisionsRef=useRef({}),lastFocusCheckRef=useRef(0),catalogModeRef=useRef('unknown'),catalogSnapshotRef=useRef(null)
  const loadedRef=useRef(new Set(cached.keys||[])),baselineRef=useRef(initial),requestRef=useRef(0),readRef=useRef(null),saveRef=useRef(false),sessionUserRef=useRef(null)

  useEffect(()=>{let alive=true;withTimeout(supabase.auth.getSession(),12000,'La sesión tardó demasiado').then(({data})=>{if(!alive)return;setSession(data.session);setAuthReady(true)}).catch(error=>{console.error(error);if(!alive)return;setAuthReady(true)});const {data:{subscription}}=supabase.auth.onAuthStateChange((_,s)=>{if(!alive)return;setSession(s);setAuthReady(true)});return()=>{alive=false;subscription.unsubscribe()}},[])
  useEffect(()=>{sessionStorage.setItem('polifan-current-page',page)},[page])
  useEffect(()=>{
    const userId=session?.user?.id||null
    // Supabase can emit SIGNED_IN again on tab focus, or TOKEN_REFRESHED
    // without changing the signed-in user. Neither should remount the page.
    if(sessionUserRef.current!==userId){
      sessionUserRef.current=userId;resetOperationalPilot();requestRef.current++;readRef.current=null;revisionsRef.current={};lastFocusCheckRef.current=0;catalogModeRef.current='unknown';catalogSnapshotRef.current=null;setFocusChanges(false)
      const fresh=emptyState();loadedRef.current=new Set();baselineRef.current=fresh;setDb(fresh);setEditingOrder(null);setLoadWarning('')
      try{localStorage.removeItem(V2_CACHE)}catch{}
      if(userId)ensurePage(page,true)
    }
  },[session?.user?.id])

  // After a longer absence, check only revision timestamps. Never reload
  // the module or mutate its data just because the tab regained visibility.
  useEffect(()=>{
    setFocusChanges(false)
    if(!session?.user?.id||page==='cut')return
    let alive=true,hiddenAt=document.hidden?Date.now():null,checking=false
    const onVisibility=async()=>{
      if(document.hidden){hiddenAt=Date.now();return}
      const now=Date.now(),previousHidden=hiddenAt;hiddenAt=null
      if(!shouldCheckOnReturn({hiddenAt:previousHidden,now,lastCheck:lastFocusCheckRef.current,busy:checking||loading||pageLoading||readRef.current!==null||saveRef.current}))return
      const keys=pageSections(page)
      if(!keys.length||!keys.every(k=>Object.hasOwn(revisionsRef.current,k)))return
      const request=requestRef.current,known={...revisionsRef.current}
      checking=true;lastFocusCheckRef.current=now
      try{
        const remote=await withTimeout(loadRevisions(keys),5000,'No se pudieron consultar las revisiones')
        if(alive&&request===requestRef.current&&!saveRef.current&&!document.hidden){
          setFocusChanges(changedRevisionKeys(keys,known,remote).length>0)
        }
      }catch{}finally{checking=false}
    }
    document.addEventListener('visibilitychange',onVisibility)
    return()=>{alive=false;document.removeEventListener('visibilitychange',onVisibility)}
  },[session?.user?.id,page,loading,pageLoading])

  // Cut planning is read-only but needs current reservations from other PCs.
  // The parent owns its only refresh loop: metadata first, changed sections
  // only, no polling or focus-triggered full downloads while hidden.
  useEffect(()=>{
    if(!session?.user?.id||page!=='cut'||loading||pageLoading)return
    let alive=true,checking=false
    const warning='No se pudieron verificar las revisiones de Para cortar; actualizá antes de cortar.'
    const checkCutRevisions=async()=>{
      if(!alive||checking||document.hidden||readRef.current!==null||saveRef.current)return
      checking=true
      const request=requestRef.current,keys=pageSections('cut')
      try{
        const remote=await withTimeout(loadRevisions(keys),5000,'No se pudieron consultar las revisiones')
        if(!alive||request!==requestRef.current||document.hidden||readRef.current!==null||saveRef.current)return
        const changed=changedRevisionKeys(keys,revisionsRef.current,remote)
        if(changed.length)await ensurePage('cut',false,true,changed)
        else setLoadWarning(old=>old===warning?'':old)
      }catch(error){
        if(alive&&request===requestRef.current)setLoadWarning(old=>old||warning)
      }finally{checking=false}
    }
    const timer=setInterval(checkCutRevisions,60000)
    return()=>{alive=false;clearInterval(timer)}
  },[session?.user?.id,page,loading,pageLoading])

  async function ensurePage(target,initialLoad=false,forceRefresh=false,onlyKeys=null){
    if(saveRef.current)return
    const request=++requestRef.current;readRef.current=request
    const slimCatalog=pageAllowsSlimCatalog(target)&&pilotEnabled(window.sessionStorage)
    const keys=onlyKeys?pageSections(target).filter(k=>onlyKeys.includes(k)):pageSections(target),full=pageNeedsFullCatalog(target),liveOrderPages=new Set(['orders','new','sheetplanner']),liveProductionKeys=target==='sheetplanner'?new Set(['orders','movements','cutBatches']):target==='operations'?new Set(['orders','movements','cutBatches']):target==='orders'?new Set(['orders','movements','stockMin','figures','cutBatches']):target==='cut'?new Set(['orders','movements','stockMin','figures','cutBatches']):target==='cutbatches'?new Set(['orders','movements','cutBatches','figures']):null,missing=full||forceRefresh?keys:keys.filter(k=>Boolean(liveProductionKeys?.has(k))||(k==='orders'&&liveOrderPages.has(target))||!loadedRef.current.has(k)||(k==='customerCatalog'&&!slimCatalog&&catalogModeRef.current==='slim'))
    if(!missing.length){readRef.current=null;setLoading(false);setPageLoading(false);return}
    if(initialLoad)setLoading(true);else setPageLoading(true)
    try{let result;if(full){const snapshot=catalogSnapshotRef.current;const canCheck=canCheckCatalogCache({snapshot,mode:catalogModeRef.current,keys,known:revisionsRef.current,loaded:loadedRef.current,forceRefresh,initialLoad,warning:Boolean(loadWarning)});const navigation=await withTimeout(loadCatalogNavigation(keys,{canCheck,snapshot,readRevisions:wanted=>withTimeout(loadRevisions(wanted),5000,'No se pudieron consultar revisiones'),readFull:wanted=>loadV2SectionsForSave(wanted,{fullCatalog:true})}),60000,'La carga del catálogo tardó demasiado');if(request!==requestRef.current)return;if(navigation.reused){setFocusChanges(false);setLoadWarning('');return}result=navigation.result;catalogSnapshotRef.current={...result.revisions}}else{result=await withTimeout(loadV2Sections(missing,{fullCatalog:false,navigation:true,session,slimCatalog}),15000,'La carga de datos tardó demasiado');if(request!==requestRef.current)return;if(Object.keys(result.data||{}).some(k=>pageSections('catalog').includes(k)))catalogSnapshotRef.current=null;}if(Object.hasOwn(result.data,'customerCatalog'))catalogModeRef.current=result.slimCatalog?'slim':full?'full':'legacy';const next={...baselineRef.current,...result.data};Object.keys(result.data).forEach(k=>loadedRef.current.add(k));revisionsRef.current={...revisionsRef.current,...result.revisions};setFocusChanges(false);baselineRef.current={...baselineRef.current,...result.data};setDb(next);setLoadWarning('');writeCache({keys:[...loadedRef.current],data:Object.fromEntries([...loadedRef.current].filter(k=>k!=='customerCatalog'||target!=='catalog').map(k=>[k,next[k]]))})}
    catch(error){if(request!==requestRef.current)return;console.error(error);setLoadWarning('No se pudieron actualizar los datos. La app quedó abierta en modo seguro; recargá antes de guardar cambios.')}
    finally{if(request===requestRef.current){readRef.current=null;setLoading(false);setPageLoading(false)}}
  }

  async function saveData(next){if(readRef.current!==null||pageLoading||loading){alert('Esperá a que termine la sincronización antes de guardar.');return{ok:false,busy:true}}if(saveRef.current){alert('Ya se está guardando otro cambio. Esperá a que termine antes de continuar.');return{ok:false,busy:true}}if(loadWarning){alert('Por seguridad no se puede guardar mientras los datos no estén sincronizados. Recargá la app y esperá a que indique Sincronizado.');return{ok:false,safeMode:true}}const keys=changedKeys(db,next);if(!keys.length)return{ok:true,data:db};if(keys.includes('customerCatalog')&&catalogModeRef.current==='slim'){alert('Abrí Catálogo y actualizá sus datos antes de modificar productos.');return{ok:false,safeMode:true}}saveRef.current=true;requestRef.current++;invalidateOperationalPilot();setSaving(true);try{const baseline=baselineRef.current,catalogSnapshot=catalogSnapshotRef.current,fullCatalog=keys.includes('customerCatalog')&&pageNeedsFullCatalog(page),canReuseSave=fullCatalog&&keys.every(k=>pageSections('catalog').includes(k))&&canCheckCatalogCache({snapshot:catalogSnapshot,mode:catalogModeRef.current,keys,known:revisionsRef.current,loaded:loadedRef.current,warning:Boolean(loadWarning)});const latestResult=await readCatalogSaveSnapshot(keys,{canCheck:canReuseSave,snapshot:catalogSnapshot,baseline,readRevisions:wanted=>withTimeout(loadRevisions(wanted),5000,'No se pudieron verificar las revisiones de guardado'),readFull:wanted=>loadV2SectionsForSave(wanted,{fullCatalog})}),latest={...db,...latestResult.data},patch={},conflicts=[];if(keys.includes('cutBatches')){const cutConflict=finishedCutConflict(baseline.cutBatches||[],next.cutBatches||[],latest.cutBatches||[]);if(cutConflict){alert(cutConflict);return{ok:false,conflict:true,error:new Error(cutConflict)}}}for(const key of keys){if(recordSections.has(key)){const merged=mergeArray(baseline[key],latest[key],next[key],key);if(!merged.ok)conflicts.push(`${key} (${merged.conflicts.length})`);else patch[key]=merged.value}else if(stable(latest[key])!==stable(baseline[key])&&stable(latest[key])!==stable(next[key]))conflicts.push(key);else patch[key]=next[key]}const blockingConflicts=conflicts;if(blockingConflicts.length){alert('Otra sesión modificó exactamente el mismo dato: '+blockingConflicts.join(', ')+'. Recargá esa sección y repetí sólo ese cambio.');return{ok:false,conflict:true}}const deltaRevision=fullCatalog?await patchCatalogDelta(patch,session?.user?.id,latestResult.revisions,latestResult.data.customerCatalog):null;const savedRevision=deltaRevision||await patchV2Sections(patch,session?.user?.id,latestResult.revisions);if(Object.keys(patch).some(k=>pageSections('catalog').includes(k)))catalogSnapshotRef.current=null;invalidateOperationalPilot();for(const k of Object.keys(patch)){if(savedRevision.updatedAt)revisionsRef.current[k]=savedRevision.updatedAt;else delete revisionsRef.current[k]}const confirmed={...db,...patch};baselineRef.current={...baselineRef.current,...patch};setDb(confirmed);writeCache({keys:[...loadedRef.current],data:Object.fromEntries([...loadedRef.current].map(k=>[k,confirmed[k]]))});return{ok:true,data:confirmed}}catch(error){console.error(error);alert('No se pudo guardar: '+error.message);return{ok:false,error}}finally{saveRef.current=false;setSaving(false)}}
  async function saveOrderData(next){return saveData(next)}
  async function logout(){if(saveRef.current)return;resetOperationalPilot();requestRef.current++;readRef.current=null;setPilotEnabled(window.sessionStorage,false);await supabase.auth.signOut();setSession(null)}
  function go(id){if(saveRef.current)return;if(id==='new'){try{localStorage.removeItem('polifan-order-draft-v1')}catch{}setEditingOrder(null)}setPage(id);setMobileOpen(false);ensurePage(id,false)}
  function openQuoteAsOrder(q){if(saveRef.current)return;const customer=q.customer||{},fullName=q.client||customer.name||'',regular=(q.items||[]).filter(i=>i.inventoryTracked!==false&&!i.manualItem).map(i=>({figure:i.figure||i.name||'',productId:i.productId||'',qty:Number(i.qty||1),inventoryTracked:true})),manual=(q.items||[]).filter(i=>i.inventoryTracked===false||i.manualItem).map(i=>({figure:i.figure||i.name||'',qty:Number(i.qty||1),unitPrice:Number(i.unitPrice||i.price||0),inventoryTracked:false,manualItem:true}));const draft={id:crypto.randomUUID(),firstName:q.firstName||customer.firstName||String(fullName).split(' ')[0]||'',lastName:q.lastName||customer.lastName||String(fullName).split(' ').slice(1).join(' '),client:fullName,phone:q.phone||customer.phone||'',dni:q.dni||customer.dni||'',email:q.email||customer.email||'',address:q.address||customer.address||'',betweenStreets:q.betweenStreets||customer.betweenStreets||'',locality:q.locality||customer.locality||'',district:q.district||customer.district||'',province:q.province||customer.province||'',postalCode:q.postalCode||customer.postalCode||'',deliveryType:q.deliveryType||'Logística GBA/CABA',carrier:q.deliveryType||'Logística GBA/CABA',delivery:q.delivery||'',priority:q.priority||'Normal',status:'Ingresado',shippingCost:q.shippingCost||'',notes:[q.notes,`Convertido desde presupuesto ${q.code}`].filter(Boolean).join(' · '),items:regular.length?regular:[{figure:'',qty:1,inventoryTracked:true}],manualItems:manual,quoteId:q.id};try{localStorage.setItem('polifan-order-draft-v1',JSON.stringify(draft))}catch{}setEditingOrder(null);setPage('new');ensurePage('new')}

  const trafficPilot=pilotEnabled(window.sessionStorage)
  function toggleTrafficPilot(){
    if(saveRef.current||loading||pageLoading)return
    if(!window.confirm(trafficPilot?'¿Volver a la sincronización habitual? Se recargará la aplicación.':'¿Activar la sincronización de prueba solo en esta pestaña? Se recargará la aplicación. Guardá tus cambios antes de continuar.'))return
    if(!setPilotEnabled(window.sessionStorage,!trafficPilot)){alert('No se pudo cambiar el modo de prueba.');return}
    resetOperationalPilot();window.location.reload()
  }
  if(!authReady)return <Loading/>;if(!session)return <Login/>;if(loading)return <Loading/>
  const navGroups=[['INICIO',[['dashboard','⌂','Inicio'],['operations','⚡','Centro operativo']]],['PEDIDOS',[['new','＋','Nuevo pedido'],['orders','▤','Pedidos'],['quotes','▤','Presupuestos'],['clients','♙','Clientes'],['webrequests','↙','Solicitudes web'],['calendar','◫','Calendario']]],['PRODUCCIÓN',[['sheetplanner','◎','Generar placas'],['cut','✂','Para cortar'],['cutbatches','▦','En corte'],['stock','◇','Inventario'],['svglibrary','⌁','Biblioteca SVG']]],['CATÁLOGO',[['catalog','▦','Catálogo'],['assistant','✦','Asistente del catálogo'],['trust','★','Fotos y reseñas']]],['ADMINISTRACIÓN',[['expenses','◉','Caja y gastos'],['costs','◫','Costos'],['monthly','▥','Resumen mensual'],['analytics','◒','Estadísticas']]],['CONFIGURACIÓN',[['settings','⚙','Configuración']]]]
  return <div className="app v2-shell"><aside className={'sidebar '+(mobileOpen?'open':'')}><div className="brand"><img className="brand-logo" src="/logo-tu-vida-en-tinta.png" alt="Tu Vida En Tinta"/><div><small>TU VIDA EN TINTA</small><b>POLIFAN <em>V2</em></b><span className="version-badge">{APP_VERSION_LABEL} · {APP_UPDATED_AT}</span></div></div><nav>{navGroups.map(([group,items])=><div className="nav-group" key={group}><small>{group}</small>{items.map(([id,icon,label])=><button key={id} className={page===id?'active':''} onClick={()=>go(id)}><span>{icon}</span>{label}</button>)}</div>)}</nav><div className="side-help"><b>Arquitectura V2</b><small>Carga por módulos · sincronización selectiva</small></div></aside><div className="content"><header><button className="menu" onClick={()=>setMobileOpen(v=>!v)}>☰</button><div className="v2-header-title"><small>ESPACIO DE PRODUCCIÓN</small><b>{navGroups.flatMap(g=>g[1]).find(x=>x[0]===page)?.[2]||'Polifan'}</b></div><div className="header-right"><span className={'sync '+(saving?'saving':'')}>{saving?'Guardando cambio…':pageLoading?'Cargando módulo…':loadWarning?'Modo seguro':'Sincronizado'}</span><div className="avatar">{session.user.email?.[0]?.toUpperCase()||'A'}</div><div className="user"><b>{session.user.email?.split('@')[0]}</b><small>Administrador</small></div><button className="ghost" title="Actualizar los datos de este módulo sin reiniciar la aplicación" disabled={saving||pageLoading} onClick={()=>ensurePage(page,false,true)}>{focusChanges?'Actualizar · cambios disponibles':'Actualizar'}</button><button className="ghost" title="Prueba de tráfico en esta pestaña" disabled={saving||pageLoading} onClick={toggleTrafficPilot}>{trafficPilot?'Tráfico: prueba activa':'Probar tráfico'}</button><button className="ghost" disabled={saving} onClick={logout}>Salir</button></div></header>{loadWarning&&<div style={{margin:'12px 24px',padding:'12px 16px',border:'1px solid #f59e0b',borderRadius:12,background:'#fffbeb'}}>{loadWarning}</div>}<main className={pageLoading?'v2-page-loading':''}><Suspense fallback={<Loading/>}>{page==='dashboard'&&<Dashboard db={db} go={go}/>} {page==='operations'&&<OperationsHub db={db} onSave={saveData} go={go}/>} {page==='new'&&<OrderForm key={editingOrder?.id||'new'} db={db} onSave={saveOrderData} editing={editingOrder} clearEdit={()=>setEditingOrder(null)}/>} {page==='orders'&&<><DispatchPanel db={db} onSave={saveData}/><Orders db={db} onSave={saveData} onEdit={o=>{if(saveRef.current)return;setEditingOrder(o);setPage('new');ensurePage('new')}}/><OrdersFinance db={db}/></>}{page==='calendar'&&<ProductionCalendar db={db} onSave={saveData} go={go}/>} {page==='cut'&&<CutList db={db} refreshing={pageLoading} loadWarning={loadWarning} goMotor={()=>go('sheetplanner')}/>} {page==='cutbatches'&&<CutBatches db={db} onSave={saveData}/>} {page==='sheetplanner'&&<MotorDefinitivo db={db} onSave={saveData}/>} {page==='svglibrary'&&<SvgLibrary db={db} onSave={saveData}/>} {page==='stock'&&<Stock db={db} onSave={saveData}/>} {page==='clients'&&<Clients db={db} onSave={saveData} go={go}/>} {page==='assistant'&&<CatalogAssistant db={db} onSave={saveData}/>} {page==='quotes'&&<Quotes db={db} onSave={saveData} onOpenOrder={openQuoteAsOrder}/>} {page==='webrequests'&&<WebRequests db={db} onSave={saveData} canConfirm={!loadWarning&&!pageLoading&&!loading}/>} {page==='trust'&&<CustomerTrust db={db} onSave={saveData}/>} {page==='catalog'&&<><CatalogAccess/><CatalogAdmin db={db} onSave={saveData}/></>} {page==='analytics'&&<Analytics db={db}/>} {page==='expenses'&&<Expenses db={db} onSave={saveData}/>} {page==='monthly'&&<Monthly db={db}/>} {page==='costs'&&<CostSettings db={db} onSave={saveData}/>} {page==='settings'&&<Settings db={db} onSave={saveData}/>}</Suspense></main></div></div>
}