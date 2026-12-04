// Read-only pilot: three explicit RPCs, no table mutations or data display.
export async function measurePilot(rpc){
 const keys=['orders','movements','stockMin','figures','cutBatches']
 const encoder=new TextEncoder()
 const invoke=async(name,args)=>{
  const start=performance.now()
  const {data,error}=await rpc(name,args)
  if(error||!data||typeof data!=='object')throw Error('No se pudo completar la lectura: '+name)
  return {data,bytes:encoder.encode(JSON.stringify(data)).length,ms:Math.round(performance.now()-start)}
 }
 const a=await invoke('get_v2_sections_delta_lab',{p_keys:keys,p_known:{}})
 if(!keys.every(k=>Object.hasOwn(a.data.data||{},k)&&/^[a-f0-9]{64}$/.test(a.data.tokens?.[k]||'')))throw Error('Respuesta inicial incompleta')
 const b=await invoke('get_v2_sections_delta_lab',{p_keys:keys,p_known:a.data.tokens})
 if(!b.data.data||!keys.every(k=>Object.hasOwn(b.data.data,k)||b.data.tokens?.[k]===a.data.tokens[k]))throw Error('Respuesta selectiva incompleta')
 const c=await invoke('get_web_request_preflight_lab',{})
 if(!Array.isArray(c.data.orders)||!Array.isArray(c.data.customerCatalog)||!Array.isArray(c.data.productionClosedDates)||c.data.customerCatalog.some(p=>Object.hasOwn(p,'image')||Object.hasOwn(p,'imageData')||Object.hasOwn(p,'photo')))throw Error('Respuesta de solicitudes inválida')
 return {firstBytes:a.bytes,repeatBytes:b.bytes,preflightBytes:c.bytes,firstMs:a.ms,repeatMs:b.ms,preflightMs:c.ms,changedSections:Object.keys(b.data.data).length,orders:c.data.orders.length,products:c.data.customerCatalog.length}
}
