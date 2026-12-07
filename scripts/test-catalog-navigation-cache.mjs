import assert from 'node:assert/strict'
import {canCheckCatalogCache,loadCatalogNavigation} from '../src/lib/catalogNavigationCache.mjs'
const keys=['customerCatalog','catalogCollections','customerSettings']
const rev=Object.fromEntries(keys.map(k=>[k,'2026-12-07T13:00:00.000001Z']))
const context={snapshot:rev,known:{...rev},mode:'full',keys,loaded:new Set(keys)}
assert.equal(canCheckCatalogCache(context),true)
for(const patch of [{mode:'slim'},{mode:'unknown'},{snapshot:null},{forceRefresh:true},{initialLoad:true},{warning:true},{loaded:new Set(['customerCatalog'])},{known:{...rev,customerCatalog:'changed'}},{snapshot:{...rev,customerCatalog:''}}])assert.equal(canCheckCatalogCache({...context,...patch}),false)
async function run(remote,canCheck=true,fail=false){
 let reads=0,full=0;const result=await loadCatalogNavigation(keys,{canCheck,snapshot:rev,readRevisions:async()=>{reads++;if(fail)throw Error('offline');return remote},readFull:async()=>{full++;return {data:{customerCatalog:[{id:'a',image:'original'}]},revisions:remote}}})
 return {reads,full,result}
}
let x=await run(rev);assert.equal(x.result.reused,true);assert.equal(x.reads,1);assert.equal(x.full,0)
x=await run({...rev,customerCatalog:'2026-12-07T13:00:00.000002Z'});assert.equal(x.result.reused,false);assert.equal(x.full,1)
x=await run({customerCatalog:rev.customerCatalog});assert.equal(x.full,1)
x=await run(rev,true,true);assert.equal(x.full,1)
x=await run(rev,false);assert.equal(x.reads,0);assert.equal(x.full,1)
console.log('catalog navigation cache checks passed')
