// Candidate only: opt-in local navigation reads; never use for CAS writes.
// A real authenticated session object scopes this cache. No persistent storage.
import {createSectionReader} from './sectionDeltaReader.mjs'
const allowed=new Set(['orders','movements','cutBatches','stockMin','figures','costSettings','packagingStock','clients','quotes','productionClosedDates','packedDeliveryDates','generatedSheets','svgLibrary','svgAnalysisHistory','inventoryRecount','inventoryRecountCloseout','customerSettings','chatbotSettings','catalogCollections','customerReviews','customerPhotos','expenses','incomes','attentionTemplates'])
export function deltaLabEnabled(env,hostname){
 return env==='1'&&['localhost','127.0.0.1','[::1]'].includes(hostname)
}
export function createNavigationDelta({rpc,legacy,enabled=false}){
 let unavailable=false
 const reader=createSectionReader(async(keys,known)=>{
  const {data,error}=await rpc('get_v2_sections_delta_lab',{p_keys:keys,p_known:known})
  if(error)throw error
  return data
 })
 function reset(){reader.reset(null);unavailable=false}
 function load(keys,options={}){
  const {session,fullCatalog=false,navigation=false}=options
  if(!enabled||!navigation||!session?.user?.id||fullCatalog||keys.some(k=>!allowed.has(k))||unavailable)return legacy(keys,{fullCatalog})
  return readExperimental(keys,session,fullCatalog)
 }
 async function readExperimental(keys,session,fullCatalog){
  try{return {...await reader.read(keys,{session}),updatedAt:''}}
  catch(error){
   // ONLY missing experimental RPC triggers fallback. Authorization, network,
   // stale and malformed responses must fail closed, not silently serve cache.
   if(error?.code!=='PGRST202'||!String(error.message||'').includes('get_v2_sections_delta_lab'))throw error
   reader.reset(null);unavailable=true
   return legacy(keys,{fullCatalog})
  }
 }
 return {load,reset}
}
