import React,{useEffect,useMemo,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {supabase} from '../supabase'
import {Title} from '../components/UI'
import {money} from '../lib/format'
import {upsertClientFromOrder} from '../lib/clients'
import {estimateProductionAvailability,todayArgentinaISO} from '../lib/production'
import {downloadOrderReceiptJpg} from '../lib/orderReceipt'
import {isCandyOrderItem} from '../lib/inventory'
import {createWebRequestPreflight} from '../lib/webRequestPreflightLab.mjs'
import {pilotEnabled} from '../lib/operationalTrafficPilot.mjs'
import {invalidateOperationalPilot} from '../lib/v2Data'

const pending=r=>['Pendiente de pago','Presupuesto enviado'].includes(r.status)
export default function WebRequests({db,canConfirm=true}){
 const [rows,setRows]=useState([]),[detail,setDetail]=useState(null),[view,setView]=useState('pending'),[confirmingId,setConfirmingId]=useState(null)
 const confirmingRef=useRef(false)
 async function load(){const {data,error}=await supabase.from('web_requests').select('*').order('created_at',{ascending:false});if(error)alert('No se pudieron cargar las solicitudes: '+error.message);else setRows(data||[])}
 useEffect(()=>{load()},[])
 async function confirmRow(r){
  if(confirmingRef.current||confirmingId!==null)return
  if(!canConfirm)return alert('Actualizá los datos antes de confirmar la solicitud.')
  if(!window.confirm(`¿Confirmar el pago de ${r.code} y crear el pedido?`))return
  confirmingRef.current=true;setConfirmingId(r.id)
  try {
  const preflight=createWebRequestPreflight({
   enabled:pilotEnabled(window.sessionStorage),
   rpc:(name,args)=>supabase.rpc(name,args),
   legacy:async()=>{const {data:fresh,error}=await supabase.from('app_state').select('data').eq('id','main').maybeSingle();if(error)throw error;if(!fresh?.data)throw Error('No se encontró el estado principal');return fresh.data}
  })
  let freshDb
  try{freshDb=await preflight()}catch(error){return alert('No se pudo preparar el pedido: '+error.message)}
  const freshOrders=Array.isArray(freshDb.orders)?freshDb.orders:[]
  const existing=freshOrders.find(o=>String(o.notes||'').includes(`Solicitud ${r.code}`));if(existing){await supabase.from('web_requests').update({status:'Pago confirmado'}).eq('id',r.id);await load();setDetail(null);return alert(`La solicitud ya corresponde al pedido #${existing.number}. No se creó un duplicado.`)}
  const c=r.customer||{},pickup=(c.method||'Logística')==='Retiro en el local';let shippingCost=0,shippingPaid='No corresponde'
  if(!pickup){const value=window.prompt('Costo de envío ya presupuestado (solo números):','0');if(value===null)return;shippingCost=Math.max(0,Number(String(value).replace(/[^0-9.,]/g,'').replace(',','.'))||0);shippingPaid=window.confirm('¿El costo de envío ya está PAGADO?\nAceptar = Pagado · Cancelar = Pendiente de pago')?'Pagado':'Pendiente de pago'}
  const estimate=!r.estimated_from?estimateProductionAvailability(freshOrders,Number(r.quantity||0),freshDb.productionClosedDates||db.productionClosedDates||[]):null,now=new Date().toISOString()
  const order={id:crypto.randomUUID(),number:'',date:todayArgentinaISO(),delivery:r.estimated_from||estimate?.productionDate||'',firstName:c.firstName||'',lastName:c.lastName||'',client:c.name||[c.firstName,c.lastName].filter(Boolean).join(' '),phone:c.phone||'',dni:c.dni||'',email:c.email||'',address:c.address||'',betweenStreets:c.betweenStreets||'',locality:c.locality||'',district:c.district||'',province:c.province||'',postalCode:c.postalCode||'',zone:[c.locality,c.province].filter(Boolean).join(' · '),deliveryType:c.method||'Logística',carrier:c.method||'Logística',agencyDelivery:c.agencyDelivery||'',priority:'Normal',status:'Ingresado',paid:'Sí',shippingPackaging:pickup?'No':'Sí',shippingCost,shippingPaid,items:(r.items||[]).map(i=>({figure:i.name||i.figure,productId:i.productId||'',qty:Number(i.qty||0),inventoryTracked:!isCandyOrderItem(freshDb,i)})),total:Number(r.estimated_total||0),notes:[r.notes,`Solicitud ${r.code}`].filter(Boolean).join(' · '),createdAt:now,updatedAt:now}
  const client=upsertClientFromOrder([],order)[0]||null
  const {data:created,error:createError}=await supabase.rpc('confirm_web_request_atomic',{p_request_id:r.id,p_order:order,p_client:client})
  if(createError){
   const timedOut=/statement timeout|57014/i.test(createError.message||'')
   return alert(timedOut?'Supabase agotó el tiempo al confirmar. No vuelvas a intentar todavía: primero hay que comprobar que la solicitud siga pendiente y que no exista un pedido asociado.':'No se pudo confirmar. Verificá el estado de la solicitud antes de reintentar: '+createError.message)
  }
  const result=Array.isArray(created)?created[0]:created,next=result?.order_number
  if(!next)return alert('El servidor no devolvió el número del pedido. No vuelvas a confirmar hasta verificarlo.')
  invalidateOperationalPilot()
  const finalOrder={...order,number:next}
  try{await downloadOrderReceiptJpg(finalOrder)}catch(e){console.error(e)}
  await load();setDetail(null);alert(`Pedido #${next} creado y confirmado en una sola operación segura.`)
  } finally {confirmingRef.current=false;setConfirmingId(null)}
 }
 const visible=useMemo(()=>view==='pending'?rows.filter(pending):rows.filter(r=>!pending(r)),[rows,view])
 const modal=detail?createPortal(<div className="web-request-modal-backdrop" style={{position:'fixed',inset:0,zIndex:100000,overflowY:'auto',padding:'24px 16px',display:'flex',justifyContent:'center',alignItems:'flex-start',boxSizing:'border-box'}}><div className="web-request-modal panel" style={{width:'min(920px, calc(100vw - 32px))',maxWidth:'920px',maxHeight:'calc(100vh - 48px)',overflowY:'auto',overflowX:'hidden',margin:0,boxSizing:'border-box'}}><div className="panel-heading" style={{position:'sticky',top:0,zIndex:3,background:'#fff',paddingTop:4}}><div style={{minWidth:0}}><h2 style={{overflowWrap:'anywhere'}}>{detail.code}</h2><small>{detail.customer?.name}</small></div><button className="ghost" onClick={()=>setDetail(null)}>Cerrar</button></div><div className="request-summary-cards"><span><b>{detail.quantity}</b> piezas</span><span><b>{money(detail.estimated_total)}</b> total</span></div><div className="table-wrap" style={{overflowX:'auto'}}><table><thead><tr><th>Producto</th><th>Cantidad</th></tr></thead><tbody>{(detail.items||[]).map((i,n)=><tr key={n}><td>{i.name||i.figure}</td><td>{i.qty}</td></tr>)}</tbody></table></div>{pending(detail)&&<button className="primary" style={{width:'100%'}} disabled={!canConfirm||confirmingId!==null} onClick={()=>confirmRow(detail)}>Confirmar pago y crear pedido</button>}</div></div>,document.body):null
 return <><Title title="Solicitudes web" sub="Confirmación atómica: Supabase reserva el número, crea el pedido y confirma la solicitud en una sola operación."/><div className="request-tabs"><button className={view==='pending'?'active':''} onClick={()=>setView('pending')}>Pendientes</button><button className={view==='history'?'active':''} onClick={()=>setView('history')}>Historial</button></div><div className="panel table-wrap operational-table"><table><thead><tr><th>Código</th><th>Cliente</th><th>Piezas</th><th>Entrega</th><th>Total</th><th>Estado</th><th className="actions-cell">Acción</th></tr></thead><tbody>{visible.map(r=><tr key={r.id}><td data-label="Código"><b>{r.code}</b></td><td data-label="Cliente">{r.customer?.name||''}</td><td data-label="Piezas">{r.quantity}</td><td data-label="Entrega">{r.estimated_from||'A confirmar'}</td><td data-label="Total">{money(r.estimated_total)}</td><td data-label="Estado">{r.status}</td><td className="actions-cell" data-label="Acción"><button className="ghost" onClick={()=>setDetail(r)}>Ver</button>{pending(r)&&<button className="primary" disabled={!canConfirm||confirmingId!==null} onClick={()=>confirmRow(r)}>Confirmar directo</button>}</td></tr>)}</tbody></table></div>{modal}</>
}