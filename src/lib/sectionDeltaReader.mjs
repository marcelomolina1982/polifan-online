// Experimental, no live network or persistent browser cache.
// Cache is per authenticated session and per representation, never trusted for CAS writes.
export function createSectionReader(fetchDelta){
 let generation=0,scope=null
 const cache=new Map()
 function reset(nextScope){generation++;scope=nextScope;cache.clear()}
 async function read(keys,{session,representation='normal'}={}){
  if(!session)throw Error('authentication required')
  if(scope!==session)reset(session)
  const wanted=[...new Set(keys)].sort()
  if(!wanted.length)return {data:{},revisions:{}}
  const epoch=++generation
  const prior=Object.fromEntries(wanted.filter(k=>cache.has(representation+':'+k)).map(k=>[k,cache.get(representation+':'+k)]))
  const known=Object.fromEntries(Object.entries(prior).map(([k,v])=>[k,v.token]))
  const result=await fetchDelta(wanted,known,representation)
  if(epoch!==generation||scope!==session)throw Error('superseded response')
  const data={},revisions={},staged=[]
  for(const k of wanted){
   const token=result?.tokens?.[k]
   if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token)||!Object.hasOwn(result?.revisions||{},k))throw Error('invalid snapshot '+k)
   let value
   if(Object.hasOwn(result?.data||{},k))value=result.data[k]
   else if(prior[k]?.token===token)value=prior[k].value
   else throw Error('missing changed section '+k)
   data[k]=structuredClone(value);revisions[k]=result.revisions[k]
   staged.push([representation+':'+k,{token,value:structuredClone(value)}])
  }
  for(const [k,v] of staged)cache.set(k,v)
  return {data,revisions}
 }
 return {read,reset}
}
