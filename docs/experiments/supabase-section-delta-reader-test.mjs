import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createSectionReader} from './supabase-section-delta-reader.mjs'
let server={orders:[{id:1,qty:2}],movements:[{id:2,qty:3}],customerCatalog:[{id:1,image:'synthetic'}]},rev=1
let lastKnown,lastData,override=null
function snapshot(keys,known,representation){
 const tokens={},revisions={},data={}
 for(const k of keys){
  const value=k==='customerCatalog'&&representation==='normal'?server[k].map(({image,...rest})=>rest):server[k]
  if(value===undefined)continue
  const token=createHash('sha256').update(JSON.stringify(value)).digest('hex')
  tokens[k]=token;revisions[k]=rev
  if(known[k]!==token)data[k]=structuredClone(value)
 }
 return {tokens,revisions,data}
}
const reader=createSectionReader(async(keys,known,representation)=>{
 lastKnown=known
 const result=snapshot(keys,known,representation);lastData=result.data
 if(override)return override(result)
 return result
})
const a={session:'user-a'}
let result=await reader.read(['orders','movements'],a)
assert.equal(result.data.orders[0].qty,2);assert.deepEqual(lastKnown,{});console.log('PASS 1: first read obtains all data')
result.data.orders[0].qty=99
result=await reader.read(['orders','movements'],a)
assert.deepEqual(lastData,{});assert.equal(result.data.orders[0].qty,2);console.log('PASS 2: unchanged read transfers no sections; cached objects are isolated')
server.orders[0].qty=4;rev++
result=await reader.read(['orders','movements'],a)
assert.deepEqual(Object.keys(lastData),['orders']);assert.equal(result.data.orders[0].qty,4);assert.equal(result.revisions.orders,2);console.log('PASS 3: only changed section transferred')
server.orders[0].qty=5
result=await reader.read(['orders'],a)
assert.equal(result.data.orders[0].qty,5);console.log('PASS 4: direct change without revision bump detected')
await reader.read(['customerCatalog'],a)
result=await reader.read(['customerCatalog'],{...a,representation:'full'})
assert.deepEqual(lastKnown,{});assert.equal(result.data.customerCatalog[0].image,'synthetic');console.log('PASS 5: full and light catalog caches isolated')
override=r=>({...r,data:{},tokens:{orders:'0'.repeat(64)}})
await assert.rejects(reader.read(['orders'],a),/missing changed section/)
override=null
assert.equal((await reader.read(['orders'],a)).data.orders[0].qty,5);console.log('PASS 6: malformed response rejected without cache poisoning')
await assert.rejects(reader.read(['missing'],a),/invalid snapshot/)
console.log('PASS 7: absent section not treated as empty')
await reader.read(['orders'],{session:'user-b'})
assert.deepEqual(lastKnown,{});console.log('PASS 8: different session never receives previous cache')
let release
override=r=>new Promise(resolve=>{release=()=>resolve(r)})
const pending=reader.read(['orders'],{session:'user-b'})
override=null;reader.reset(null)
release();await assert.rejects(pending,/superseded/)
console.log('PASS 9: logout rejects in-flight response')
await assert.rejects(reader.read(['orders'],{}),/authentication required/)
console.log('PASS 10: unauthenticated read refused')
server.orders=[];result=await reader.read(['orders'],a)
assert.deepEqual(result.data.orders,[]);console.log('PASS 11: real empty section retained')
let unblock
override=r=>new Promise(resolve=>{unblock=()=>resolve(r)})
const old=reader.read(['orders'],a)
override=null;server.orders=[{id:1,qty:8}]
await reader.read(['orders'],a);unblock();await assert.rejects(old,/superseded/)
console.log('PASS 12: late response cannot overwrite newer snapshot')
