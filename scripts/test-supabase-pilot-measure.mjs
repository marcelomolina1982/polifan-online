import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {measurePilot} from '../src/lib/supabasePilotMeasure.mjs'
const keys=['orders','movements','stockMin','figures','cutBatches']
const tokens=Object.fromEntries(keys.map(k=>[k,'a'.repeat(64)]))
const payload=Object.fromEntries(keys.map(k=>[k,[]]))
payload.orders=[{id:'synthetic',notes:'x'.repeat(5000)}]
let calls=[]
const rpc=async(name,args)=>{
 calls.push({name,args})
 if(name==='get_web_request_preflight_lab')return {data:{orders:[],customerCatalog:[{id:'a',name:'Mate',category:'Carameleras'}],productionClosedDates:[]}}
 return {data:{tokens,data:calls.length===1?payload:{}}}
}
const r=await measurePilot(rpc)
assert.equal(calls.length,3)
assert.deepEqual(calls[0].args,{p_keys:keys,p_known:{}})
assert.deepEqual(calls[1].args,{p_keys:keys,p_known:tokens})
assert.equal(r.changedSections,0)
assert.ok(r.repeatBytes<r.firstBytes)
assert.equal(r.products,1)
assert.ok(!JSON.stringify(r).includes('synthetic'))
console.log('PASS: exactly three reads, byte metrics and no personal payload')
await assert.rejects(measurePilot(async()=>({error:{message:'denied'}})),/No se pudo/)
console.log('PASS: permission error stops test')
let n=0
await assert.rejects(measurePilot(async()=>({data:++n===1?{tokens,data:payload}: {data:{}}})),/selectiva incompleta/)
console.log('PASS: incomplete second response rejected')
const page=readFileSync(new URL('../src/supabase-piloto.js',import.meta.url),'utf8')
assert.match(page,/persistSession:false,autoRefreshToken:false,detectSessionInUrl:false/)
assert.match(page,/signOut\(\{scope:'local'\}\)/)
assert.doesNotMatch(page,/\.from\(|localStorage|sessionStorage|service_role/)
console.log('PASS: isolated in-memory session, no table writes or storage')
