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
