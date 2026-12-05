import assert from 'node:assert/strict'
import fs from 'node:fs'
import {createOperationalPilot,pilotEnabled,setPilotEnabled} from '../src/lib/operationalTrafficPilot.mjs'
const values=new Map(),storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)}
assert.equal(pilotEnabled(storage),false)
assert.equal(setPilotEnabled(storage,true),true)
assert.equal(pilotEnabled(storage),true)
assert.equal(setPilotEnabled(storage,false),true)
assert.equal(pilotEnabled(storage),false)
assert.equal(pilotEnabled({getItem(){throw Error('blocked')}}),false)
console.log('PASS 1: explicit tab opt-in and reversible default')
let enabled=false,requests=[],legacyCalls=[],metrics=[],payload=[{id:'test',qty:1}],token='a'.repeat(64),fault=null
const rpc=async(name,args)=>{
 requests.push({name,args})
 if(fault)return {error:fault}
 return {data:{tokens:{orders:token},revisions:{orders:'rev'},data:args.p_known.orders===token?{}:{orders:payload}}}
}
const legacy=(k,o)=>{legacyCalls.push({k,o});return Promise.resolve({legacy:true})}
const pilot=createOperationalPilot({rpc,legacy,enabled:()=>enabled,observe:m=>metrics.push(m)})
const session={user:{id:'test-admin'},access_token:'synthetic-token'}
const nav={navigation:true,session}
assert.equal((await pilot.load(['orders'],nav)).legacy,true);assert.equal(requests.length,0)
enabled=true
assert.equal((await pilot.load(['orders'],{session})).legacy,true)
assert.equal((await pilot.load(['customerCatalog'],nav)).legacy,true)
assert.equal((await pilot.load(['orders'],{...nav,fullCatalog:true})).legacy,true)
assert.equal(requests.length,0)
console.log('PASS 2: default, writes, catalog and full catalog preserve legacy route')
let first=await pilot.load(['orders'],nav)
first.data.orders[0].qty=99
assert.equal((await pilot.load(['orders'],nav)).data.orders[0].qty,1)
assert.equal(requests.at(-1).args.p_known.orders,token)
assert.equal(metrics.at(-1).changed,0)
assert.ok(metrics.at(-1).bytes<metrics[0].bytes)
console.log('PASS 3: verified repeat reads, metric and clone isolation')
token='b'.repeat(64);payload=[{id:'test',qty:2}]
assert.equal((await pilot.load(['orders'],nav)).data.orders[0].qty,2)
console.log('PASS 4: changed remote data is returned')
pilot.invalidate()
await pilot.load(['orders'],nav);assert.deepEqual(requests.at(-1).args.p_known,{})
await pilot.load(['orders'],{navigation:true,session:{...session,access_token:'other-token'}});assert.deepEqual(requests.at(-1).args.p_known,{})
console.log('PASS 5: cache invalidated on saves and session changes')
fault={code:'42501',message:'administrator required'}
let oldCount=legacyCalls.length
await assert.rejects(pilot.load(['orders'],nav),e=>e.code==='42501');assert.equal(legacyCalls.length,oldCount)
console.log('PASS 6: revoked access fails closed')
fault={code:'PGRST202',message:'Could not find get_v2_sections_delta_lab'}
assert.equal((await pilot.load(['orders'],nav)).legacy,true)
const last=requests.length;await pilot.load(['orders'],nav);assert.equal(requests.length,last)
console.log('PASS 7: missing endpoint fallback has no repeated retry')
pilot.reset();fault=null;await pilot.load(['orders'],nav);assert.deepEqual(requests.at(-1).args.p_known,{})
console.log('PASS 8: reset restarts fresh')
let resolve
const delayed=createOperationalPilot({rpc:()=>new Promise(r=>resolve=r),legacy,enabled:()=>true})
const pending=delayed.load(['orders'],nav)
delayed.reset();resolve({data:{tokens:{orders:token},revisions:{orders:'rev'},data:{orders:payload}}})
await assert.rejects(pending,/reemplazada/)
console.log('PASS 9: late response after logout cannot enter cache')
const app=fs.readFileSync(new URL('../src/AppV2.jsx',import.meta.url),'utf8')
const loader=fs.readFileSync(new URL('../src/lib/v2Data.js',import.meta.url),'utf8')
assert.match(app,/loadV2Sections\(missing,\{fullCatalog:full,navigation:true,session\}\)/)
assert.match(app,/latestResult=await loadV2Sections\(keys,\{fullCatalog:keys\.includes/)
assert.match(app,/await patchV2Sections\(patch,session\?\.user\?\.id,latestResult\.revisions\);invalidateOperationalPilot\(\)/)
assert.match(loader,/supabase\.rpc\('patch_v2_sections_cas',args\)/)
assert.match(app,/setPilotEnabled\(window.sessionStorage,false\)/)
console.log('PASS 10: real app navigation connected; writes unchanged; logout disables pilot')

let finishOlder,finishNewer,calls=0
const overlapping=createOperationalPilot({rpc:()=>new Promise(resolve=>{if(++calls===1)finishOlder=resolve;else finishNewer=resolve}),legacy,enabled:()=>true})
const older=overlapping.load(['orders'],nav),newer=overlapping.load(['orders'],nav)
finishNewer({data:{tokens:{orders:'c'.repeat(64)},revisions:{orders:'r2'},data:{orders:[{id:'test',qty:3}]}}})
assert.equal((await newer).data.orders[0].qty,3)
finishOlder({data:{tokens:{orders:'a'.repeat(64)},revisions:{orders:'r1'},data:{orders:[{id:'test',qty:1}]}}})
await assert.rejects(older,/reemplazada/)
console.log('PASS 11: overlapping reads cannot overwrite newer data')
let finishSaveRead
const beforeSave=createOperationalPilot({rpc:()=>new Promise(resolve=>finishSaveRead=resolve),legacy,enabled:()=>true})
const preSaveRead=beforeSave.load(['orders'],nav)
beforeSave.invalidate()
finishSaveRead({data:{tokens:{orders:token},revisions:{orders:'rev'},data:{orders:payload}}})
await assert.rejects(preSaveRead,/reemplazada/)
console.log('PASS 12: pre-save read cannot re-enter cache after invalidation')
assert.match(app,/const request=\+\+requestRef.current;readRef.current=request/)
assert.match(app,/if\(readRef.current!==null\|\|pageLoading\|\|loading\)/)
assert.match(app,/if\(request===requestRef.current\)\{readRef.current=null;setLoading\(false\)/)
assert.match(app,/sessionUserRef.current!==userId/)
assert.match(app,/loadedRef.current=new Set\(\);baselineRef.current=fresh;setDb\(fresh\)/)
assert.match(app,/if\(saveRef.current\)return;resetOperationalPilot\(\);requestRef.current\+\+;readRef.current=null/)
console.log('PASS 13: UI synchronous read guard, cache reset on user change and logout save guard wired')

const authEffect=app.match(/useEffect\(\(\)=>\{\s*const userId=session\?\.user\?\.id\|\|null[\s\S]*?\},\[session\?\.user\?\.id\]\)/)?.[0]
assert.ok(authEffect,'auth effect must depend on stable user ID, not session object')
assert.match(authEffect,/if\(sessionUserRef.current!==userId\)\{[\s\S]*if\(userId\)ensurePage\(page,true\)\s*\}/)
assert.doesNotMatch(app,/\},\[session\]\)/)
assert.match(app,/ensurePage\(page,false,true\)/)
assert.match(app,/missing=full\|\|forceRefresh\?keys:/)
assert.match(app,/onClick=\{\(\)=>go\(id\)\}/)
console.log('PASS 14: same-user auth refresh does not restart boot; explicit module refresh and navigation remain')

const {shouldCheckOnReturn,changedRevisionKeys}=await import('../src/lib/focusRevisionNotice.mjs')
assert.equal(shouldCheckOnReturn({hiddenAt:1000,now:2000,lastCheck:0,busy:false}),false)
assert.equal(shouldCheckOnReturn({hiddenAt:null,now:180000,lastCheck:0,busy:false}),false)
assert.equal(shouldCheckOnReturn({hiddenAt:1000,now:180000,lastCheck:170000,busy:false}),false)
assert.equal(shouldCheckOnReturn({hiddenAt:1000,now:180000,lastCheck:0,busy:true}),false)
assert.equal(shouldCheckOnReturn({hiddenAt:1000,now:180000,lastCheck:0,busy:false}),true)
const previous={orders:'2026-12-05 13:00:00.123456+00',movements:'2026-12-05 13:00:00+00'}
assert.deepEqual(changedRevisionKeys(['orders','movements'],previous,{orders:'2026-12-05T13:00:00.123456Z',movements:'2026-12-05T13:00:00.000000+00:00'}),[])
assert.deepEqual(changedRevisionKeys(['orders','movements'],previous,{orders:'2026-12-05T13:00:00.123457Z',movements:'2026-12-05T13:00:00Z'}),['orders'])
assert.deepEqual(changedRevisionKeys(['orders'],previous,{}),['orders'])
const focusEffect=app.match(/const onVisibility=async\(\)=>\{[\s\S]*?document\.addEventListener\('visibilitychange',onVisibility\)/)?.[0]
assert.ok(focusEffect)
assert.match(focusEffect,/loadRevisions\(keys\)/)
assert.doesNotMatch(focusEffect,/ensurePage\(|setDb\(|loadV2Sections\(|patchV2Sections\(/)
assert.match(focusEffect,/alive&&request===requestRef.current&&!saveRef.current&&!document.hidden/)
console.log('PASS 15: short tab switches no network; long absences only read revision metadata; no automatic data replacement')
