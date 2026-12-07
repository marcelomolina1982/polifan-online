import {supabase} from '../supabase'
import {readConsistentSaveSnapshot} from './consistentSaveSnapshot.mjs'
import {chooseCatalogDelta} from './catalogProductDelta.mjs'
import {createOperationalPilot,pilotEnabled} from './operationalTrafficPilot.mjs'

export const PAGE_SECTIONS={
  dashboard:['orders','movements','stockMin','figures','cutBatches'],
  operations:['orders','movements','stockMin','figures','cutBatches','costSettings','packagingStock'],
  new:['orders','clients','figures','customerCatalog','quotes','productionClosedDates'],
  orders:['orders','movements','stockMin','figures','cutBatches'],
  calendar:['orders','productionClosedDates','packedDeliveryDates'],
  cut:['orders','movements','stockMin','figures','cutBatches','customerCatalog'],
  cutbatches:['orders','movements','cutBatches','figures'],
  sheetplanner:['orders','movements','figures','svgLibrary','generatedSheets','cutBatches','customerCatalog'],
  svglibrary:['svgLibrary','figures','customerCatalog','svgAnalysisHistory'],
  stock:['orders','movements','stockMin','figures','cutBatches','inventoryRecount','inventoryRecountCloseout'],
  clients:['clients','orders'],assistant:['customerCatalog','customerSettings','chatbotSettings','catalogCollections'],quotes:['quotes','clients','figures','customerCatalog','orders'],webrequests:['quotes','orders','customerCatalog','svgLibrary'],trust:['customerReviews','customerPhotos'],catalog:['customerCatalog','catalogCollections','customerSettings'],analytics:['orders','quotes','customerCatalog'],expenses:['expenses','incomes'],monthly:['orders','expenses','incomes'],costs:['costSettings','customerCatalog'],settings:['customerSettings','attentionTemplates','chatbotSettings']
}
const uniq=list=>[...new Set((list||[]).filter(Boolean))]
const isSchemaCacheError=error=>/schema cache|Could not find the function|PGRST202/i.test(String(error?.message||error||''))
const revisionMap=rows=>Object.fromEntries((rows||[]).map(row=>[row.section_key,row.updated_at||'']))
// Share concurrent identical section loads. This reduces duplicate network responses
// without reusing stale data between separate user actions or browser sessions.
const inflightSectionLoads=new Map()
const stableSectionRequest=(keys,fullCatalog)=>JSON.stringify([uniq(keys).sort(),Boolean(fullCatalog)])
export async function loadRevisions(wanted){const {data,error}=await supabase.rpc('get_v2_section_revisions',{p_keys:wanted});if(error)throw error;return revisionMap(data)}
async function fallbackSections(wanted,{fullCatalog=false}={}){const [{data,error},revisionResult]=await Promise.all([supabase.from('app_state').select('data,updated_at').eq('id','main').maybeSingle(),supabase.from('app_state_section_revisions').select('section_key,updated_at').in('section_key',wanted)]);if(error)throw error;if(revisionResult.error)throw revisionResult.error;const source=data?.data||{},picked={};for(const key of wanted){if(key==='customerCatalog'&&!fullCatalog){picked[key]=(source.customerCatalog||[]).map(item=>{const copy={...item};delete copy.image;delete copy.imageData;delete copy.photo;return copy})}else picked[key]=source[key]}return{data:picked,updatedAt:data?.updated_at||'',revisions:revisionMap(revisionResult.data)}}
async function fetchV2Sections(keys,{fullCatalog=false,strictSnapshot=false}={}){const wanted=uniq(keys);if(!wanted.length)return{data:{},updatedAt:'',revisions:{}};try{if(fullCatalog&&wanted.includes('customerCatalog')){const normal=wanted.filter(k=>!['customerCatalog','catalogCollections','customerSettings'].includes(k));const [base,full,revisions]=await Promise.all([normal.length?supabase.rpc('get_v2_sections',{p_keys:normal}):Promise.resolve({data:[],error:null}),supabase.rpc('get_v2_catalog_full'),loadRevisions(wanted)]);if(base.error)throw base.error;if(full.error)throw full.error;const baseRow=Array.isArray(base.data)?base.data[0]:base.data,fullRow=Array.isArray(full.data)?full.data[0]:full.data;return{data:{...(baseRow?.data||{}),...(fullRow?.data||{})},updatedAt:fullRow?.updated_at||baseRow?.updated_at||'',revisions}}const [sections,revisions]=await Promise.all([supabase.rpc('get_v2_sections',{p_keys:wanted}),loadRevisions(wanted)]);if(sections.error)throw sections.error;const row=Array.isArray(sections.data)?sections.data[0]:sections.data;return{data:row?.data||{},updatedAt:row?.updated_at||'',revisions}}catch(error){if(strictSnapshot||!isSchemaCacheError(error))throw error;console.warn('V2 section RPC unavailable; using safe fallback once.',error);return fallbackSections(wanted,{fullCatalog})}}
function legacyLoadV2Sections(keys,{fullCatalog=false}={}){
  const wanted=uniq(keys)
  if(!wanted.length)return Promise.resolve({data:{},updatedAt:'',revisions:{}})
  const key=stableSectionRequest(wanted,fullCatalog)
  const existing=inflightSectionLoads.get(key)
  if(existing)return existing
  const request=fetchV2Sections(wanted,{fullCatalog})
  inflightSectionLoads.set(key,request)
  // Remove only the exact request we registered, whether it succeeds or fails.
  void request.then(
    ()=>{if(inflightSectionLoads.get(key)===request)inflightSectionLoads.delete(key)},
    ()=>{if(inflightSectionLoads.get(key)===request)inflightSectionLoads.delete(key)}
  )
  return request
}

const operationalPilot=createOperationalPilot({rpc:(name,args)=>supabase.rpc(name,args),legacy:legacyLoadV2Sections,enabled:()=>typeof window!=='undefined'&&pilotEnabled(window.sessionStorage),observe:metric=>console.info('[Polifan tráfico]',metric)})
const slimKeys=new Set(['orders','movements','stockMin','figures','cutBatches','clients','quotes','productionClosedDates','generatedSheets','svgLibrary','customerCatalog'])
const slimPilot=createOperationalPilot({rpc:(name,args)=>supabase.rpc(name,args),legacy:legacyLoadV2Sections,enabled:()=>typeof window!=='undefined'&&pilotEnabled(window.sessionStorage),endpoint:'get_v2_sections_slim_lab',eligibleKeys:slimKeys,slimCatalog:true,observe:metric=>console.info('[Polifan catálogo liviano]',metric)})
export const pageAllowsSlimCatalog=page=>['new','cut','sheetplanner','quotes'].includes(page)
export function loadV2Sections(keys,options={}){
 const wanted=uniq(keys)
 if(options.slimCatalog&&wanted.includes('customerCatalog')&&!options.fullCatalog)return slimPilot.load(wanted,options)
 return operationalPilot.load(wanted,options)
}
export function loadV2SectionsForSave(keys,{fullCatalog=false}={}){
 return readConsistentSaveSnapshot(keys,{readRevisions:loadRevisions,readSections:wanted=>fetchV2Sections(wanted,{fullCatalog,strictSnapshot:true})})
}
export function resetOperationalPilot(){operationalPilot.reset();slimPilot.reset()}
export function invalidateOperationalPilot(){operationalPilot.invalidate();slimPilot.invalidate()}

export async function patchV2Sections(patch,userId,expectedRevisions){const keys=Object.keys(patch||{}).filter(k=>!k.startsWith('_'));const clean=Object.fromEntries(keys.map(k=>[k,patch[k]]));const missing=keys.filter(key=>!Object.prototype.hasOwnProperty.call(expectedRevisions||{},key));if(missing.length)throw new Error('No se puede guardar sin revisión segura de: '+missing.join(', '));const args={p_patch:clean,p_expected_revisions:expectedRevisions||{},p_updated_by:userId||null};let lastError;for(let attempt=0;attempt<3;attempt+=1){const {data,error}=await supabase.rpc('patch_v2_sections_cas',args);if(!error){const row=Array.isArray(data)?data[0]:data;return{updatedAt:row?.updated_at||''}}lastError=error;if(!/statement timeout|canceling statement/i.test(String(error.message||error))||attempt===2)break;await new Promise(resolve=>setTimeout(resolve,700*(attempt+1)))}throw lastError}
export function pageSections(page){return PAGE_SECTIONS[page]||['orders']}
export const pageNeedsFullCatalog=page=>page==='catalog'

export async function patchCatalogDelta(patch,userId,expectedRevisions,before){
 const keys=Object.keys(patch||{}),allowed=new Set(['customerCatalog','catalogCollections','customerSettings'])
 if(!keys.includes('customerCatalog')||!keys.every(k=>allowed.has(k)))return null
 if(!keys.every(k=>Object.hasOwn(expectedRevisions||{},k)))throw Error('No se puede guardar sin revisión segura del catálogo')
 const delta=chooseCatalogDelta(before,patch.customerCatalog)
 if(!delta)return null
 const {customerCatalog,...other}=patch
 const {data,error}=await supabase.rpc('patch_v2_catalog_delta',{p_delta:delta,p_other_patch:other,p_expected_revisions:expectedRevisions,p_updated_by:userId||null})
 // Missing endpoint means this version is not installed yet; old CAS is safe.
 if(error){if(error.code==='PGRST202')return null;throw error}
 const row=Array.isArray(data)?data[0]:data
 if(!row?.updated_at)throw Error('No se recibió la confirmación del guardado del catálogo. Actualizá antes de repetir el cambio.')
 return {updatedAt:row.updated_at}
}
