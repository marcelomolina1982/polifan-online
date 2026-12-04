// Experimental, read-only confirmation preflight. Never changes the atomic writer.
export function createWebRequestPreflight({rpc,legacy,enabled=false}){
 return async function load(){
  if(!enabled)return legacy()
  const {data,error}=await rpc('get_web_request_preflight_lab',{})
  if(error){
   if(error.code==='PGRST202'&&String(error.message||'').includes('get_web_request_preflight_lab'))return legacy()
   throw error
  }
  if(!data||!Array.isArray(data.orders)||!Array.isArray(data.customerCatalog)||!Array.isArray(data.productionClosedDates))
   throw Error('Respuesta incompleta al preparar la solicitud')
  if(data.customerCatalog.some(p=>!p||typeof p.id!=='string'||typeof p.name!=='string'||typeof p.category!=='string'))
   throw Error('Catálogo incompleto al preparar la solicitud')
  return data
 }
}
