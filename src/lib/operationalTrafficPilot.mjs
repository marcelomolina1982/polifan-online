// Per-tab, explicit opt-in. No URL secret, no persistent data cache.
export const PILOT_FLAG='polifan-traffic-pilot-v1'
export function pilotEnabled(storage){try{return storage?.getItem(PILOT_FLAG)==='1'}catch{return false}}
export function setPilotEnabled(storage,enabled){try{if(enabled)storage.setItem(PILOT_FLAG,'1');else storage.removeItem(PILOT_FLAG);return pilotEnabled(storage)===enabled}catch{return false}}
const allowed=new Set(['orders','movements','stockMin','figures','cutBatches','costSettings','packagingStock','clients','quotes','productionClosedDates','packedDeliveryDates','generatedSheets','svgLibrary','svgAnalysisHistory','inventoryRecount','inventoryRecountCloseout','customerSettings','chatbotSettings','catalogCollections','customerReviews','customerPhotos','expenses','incomes','attentionTemplates'])
const clone=structuredClone
export function createOperationalPilot({rpc,legacy,enabled,observe=()=>{},endpoint='get_v2_sections_delta_lab',eligibleKeys=allowed,slimCatalog=false}){
 let sessionScope=null,epoch=0,unavailable=false
 const cache=new Map()
 function reset(){epoch++;sessionScope=null;cache.clear();unavailable=false}
 function invalidate(){epoch++;cache.clear()}
 function load(keys,options={}){
  const {navigation=false,session,fullCatalog=false}=options
  if(!navigation||!enabled()||!session?.user?.id||fullCatalog||!keys.length||keys.some(k=>!eligibleKeys.has(k)))return legacy(keys,{fullCatalog})
  // Scope includes the actual access token, so any auth refresh clears data.
  const scope=session.access_token
  if(!scope)return legacy(keys,{fullCatalog})
  if(scope!==sessionScope){reset();sessionScope=scope}
  if(unavailable)return legacy(keys,{fullCatalog})
  return read(keys,scope)
 }
 async function read(keys,scope){
  const wanted=[...new Set(keys)].sort(),started=performance.now(),id=++epoch
  const prior=new Map(wanted.filter(k=>cache.has(k)).map(k=>[k,cache.get(k)]))
  const {data,error}=await rpc(endpoint,{p_keys:wanted,p_known:Object.fromEntries([...prior].map(([k,v])=>[k,v.token]))})
  if(id!==epoch||scope!==sessionScope)throw Error('Lectura reemplazada por una más reciente')
  if(error){
   if(error.code==='PGRST202'&&String(error.message||'').includes(endpoint)){unavailable=true;cache.clear();return legacy(wanted,{fullCatalog:false})}
   throw error
  }
  const values={},revisions={},staged=[]
  for(const k of wanted){
   const t=data?.tokens?.[k],present=Object.hasOwn(data?.data||{},k)
   if(typeof t!=='string'||!/^[a-f0-9]{64}$/.test(t)||!Object.hasOwn(data?.revisions||{},k)||(!present&&prior.get(k)?.token!==t))throw Error('Respuesta selectiva incompleta')
   const value=present?data.data[k]:prior.get(k).value
   values[k]=clone(value);revisions[k]=data.revisions[k];staged.push([k,{token:t,value:clone(value)}])
  }
  if(slimCatalog&&wanted.includes('customerCatalog')){
   if(!Array.isArray(values.customerCatalog)||values.customerCatalog.some(p=>!p||typeof p.id!=='string'||typeof p.name!=='string'||['image','imageData','photo'].some(f=>Object.hasOwn(p,f))))throw Error('Catálogo liviano inválido')
  }
  for(const [k,v] of staged)cache.set(k,v)
  try{observe({bytes:new TextEncoder().encode(JSON.stringify(data)).length,ms:Math.round(performance.now()-started),changed:Object.keys(data.data||{}).length,sections:wanted.length})}catch{}
  return {data:values,revisions,updatedAt:'',...(slimCatalog?{slimCatalog:true}:{})}
 }
 return {load,reset,invalidate}
}
