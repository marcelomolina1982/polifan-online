import assert from 'node:assert/strict'
import {readCatalogSaveSnapshot,canCheckCatalogCache} from '../src/lib/catalogNavigationCache.mjs'
const keys=['customerCatalog','catalogCollections'], rev={customerCatalog:'2026-12-07T13:00:00.000001Z',catalogCollections:'2026-12-07T13:00:00.000002Z'}
const baseline={customerCatalog:[{id:'a',image:'original',price:7}],catalogCollections:[]}
const latest={customerCatalog:[{id:'a',image:'changed',price:8}],catalogCollections:[]}
const scenario=async({remote=rev,canCheck=true,missing=false,fail=false}={})=>{
 let metadata=0,full=0
 const result=await readCatalogSaveSnapshot(keys,{canCheck,snapshot:rev,baseline:missing?{customerCatalog:baseline.customerCatalog}:baseline,readRevisions:async()=>{metadata++;if(fail)throw Error('offline');return remote},readFull:async()=>{full++;return{data:latest,revisions:remote}}})
 return {metadata,full,result}
}
let x=await scenario()
assert.equal(x.metadata,1);assert.equal(x.full,0);assert.equal(x.result.reused,true)
assert.deepEqual(x.result.data,baseline);assert.deepEqual(x.result.revisions,rev)
x=await scenario({remote:{...rev,customerCatalog:'2026-12-07T13:00:00.000003Z'}})
assert.equal(x.full,1);assert.deepEqual(x.result.data,latest)
x=await scenario({remote:{customerCatalog:rev.customerCatalog}});assert.equal(x.full,1)
x=await scenario({remote:{...rev,customerCatalog:''}});assert.equal(x.full,1)
x=await scenario({fail:true});assert.equal(x.full,1)
x=await scenario({missing:true});assert.equal(x.metadata,0);assert.equal(x.full,1)
x=await scenario({canCheck:false});assert.equal(x.metadata,0);assert.equal(x.full,1)
const context={snapshot:rev,known:rev,mode:'full',keys,loaded:new Set(keys)}
assert.equal(canCheckCatalogCache(context),true)
assert.equal(canCheckCatalogCache({...context,mode:'slim'}),false)
assert.equal(canCheckCatalogCache({...context,snapshot:null}),false)
assert.equal(canCheckCatalogCache({...context,known:{...rev,customerCatalog:'changed'}}),false)
console.log('catalog save cache checks passed')
