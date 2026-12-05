import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createWebRequestPreflight} from '../src/lib/webRequestPreflightLab.mjs'
const fixture={orders:[{id:'demo',notes:'Solicitud DEMO-1'}],productionClosedDates:['2026-12-06'],customerCatalog:[{id:'c1',name:'Caramelo',category:'Golosinas'},{id:'p1',name:'Mate',category:'Carameleras'}]}
let calls=0,oldCalls=0,reply={data:fixture,error:null}
const rpc=async(name,args)=>{assert.equal(name,'get_web_request_preflight_lab');assert.deepEqual(args,{});calls++;return reply}
const legacy=async()=>{oldCalls++;return {...fixture,image:'legacy'}}
const old=createWebRequestPreflight({rpc,legacy})
assert.equal((await old()).image,'legacy');assert.equal(calls,0);console.log('PASS 1: disabled pilot keeps old read')
const pilot=createWebRequestPreflight({rpc,legacy,enabled:true})
assert.deepEqual(await pilot(),fixture);assert.equal(calls,1);console.log('PASS 2: narrow payload accepted')
reply={error:{code:'PGRST202',message:'missing get_web_request_preflight_lab'}}
assert.equal((await pilot()).image,'legacy');console.log('PASS 3: absent function falls back')
reply={error:{code:'42501',message:'administrator required'}}
await assert.rejects(pilot(),e=>e.code==='42501');assert.equal(oldCalls,2);console.log('PASS 4: denied permission never falls back')
reply={data:{...fixture,orders:null}}
await assert.rejects(pilot(),/incompleta/);console.log('PASS 5: missing orders rejected')
reply={data:{...fixture,customerCatalog:[{id:'c1',name:'Caramelo'}]}}
await assert.rejects(pilot(),/incompleto/);console.log('PASS 6: missing category rejected')
const page=readFileSync(new URL('../src/pages/WebRequests.jsx',import.meta.url),'utf8')
assert.match(page,/freshDb=await preflight\(\)/)
assert.match(page,/rpc\('confirm_web_request_atomic',\{p_request_id:r.id,p_order:order,p_client:client\}\)/)
assert.match(page,/isCandyOrderItem\(freshDb,i\)/)
assert.match(page,/estimateProductionAvailability\(freshOrders/)
assert.match(page,/const existing=freshOrders.find/)
console.log('PASS 7: existing atomic writer, duplicate check, candy classification and date estimator preserved')

assert.match(page,/enabled:pilotEnabled\(window.sessionStorage\)/)
assert.match(page,/confirmingRef.current\|\|confirmingId!==null/)
assert.match(page,/invalidateOperationalPilot\(\)\s*const finalOrder/)
console.log('PASS 8: opt-in and same-click guard; cache invalidated after confirmation')
