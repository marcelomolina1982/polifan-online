import {changedRevisionKeys} from './focusRevisionNotice.mjs'

// Only a full, consistent snapshot verified during this authenticated session may be reused.
// An explicit refresh always loads a new consistent snapshot.
export function canCheckCatalogCache({snapshot,mode,keys,known,loaded,forceRefresh=false,initialLoad=false,warning=false}){
  return !forceRefresh&&!initialLoad&&!warning&&mode==='full'&&Boolean(snapshot)&&keys.length>0&&keys.every(k=>loaded.has(k)&&typeof snapshot[k]==='string'&&snapshot[k]!==''&&typeof known[k]==='string'&&known[k]!=='')&&changedRevisionKeys(keys,snapshot,known).length===0
}
export async function loadCatalogNavigation(keys,{canCheck=false,snapshot,readRevisions,readFull}){
  if(canCheck){
    // A failed or incomplete revision lookup must not be interpreted as unchanged.
    try{
      const remote=await readRevisions(keys)
      if(keys.every(k=>typeof remote?.[k]==='string'&&remote[k]!=='')&&!changedRevisionKeys(keys,snapshot,remote).length)return {reused:true}
    }catch{}
  }
  const result=await readFull(keys)
  return {reused:false,result}
}

// Reuse only a verified full catalog baseline, never a localStorage or slim snapshot.
// The existing server-side CAS still checks these exact revisions while holding the row lock.
export async function readCatalogSaveSnapshot(keys,{canCheck=false,snapshot,baseline,readRevisions,readFull}){
  const wanted=[...new Set(keys)]
  if(canCheck&&wanted.length&&wanted.every(k=>Object.hasOwn(baseline||{},k))){
    try{
      const remote=await readRevisions(wanted)
      if(wanted.every(k=>typeof remote?.[k]==='string'&&remote[k]!=='')&&!changedRevisionKeys(wanted,snapshot,remote).length){
        return {data:Object.fromEntries(wanted.map(k=>[k,baseline[k]])),revisions:Object.fromEntries(wanted.map(k=>[k,remote[k]])),reused:true}
      }
    }catch{}
  }
  return readFull(wanted)
}
