import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {createNavigationDelta,deltaLabEnabled} from '../../src/lib/navigationDeltaLab.mjs'
const token=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
let value=[{id:'m1',qty:2}],rpcCalls=0,legacyCalls=0,known={},fault=null
const pending=Promise.resolve({data:{legacy:true}})
const rpc=async(name,args)=>{
 assert.equal(name,'get_v2_sections_delta_lab');rpcCalls++;known=args.p_known
 if(fault)return {error:fault}
 return {data:{tokens:{movements:token(value)},revisions:{movements:'2026-12-03T12:00:00Z'},data:known.movements===token(value)?{}:{movements:value}}}
}
const legacy=()=>{legacyCalls++;return pending}
const session={user:{id:'synthetic-admin'}}
const nav={session,navigation:true}
assert.equal(deltaLabEnabled('1','localhost'),true)
assert.equal(deltaLabEnabled('1','app.example.com'),false)
assert.equal(deltaLabEnabled(undefined,'localhost'),false)
const disabled=createNavigationDelta({rpc,legacy})
assert.equal(disabled.load(['movements'],nav),pending);assert.equal(rpcCalls,0)
console.log('PASS 1: default and remote hosts preserve legacy request')
const lab=createNavigationDelta({rpc,legacy,enabled:true})
assert.equal(lab.load(['movements'],{session}),pending)
assert.equal(lab.load(['customerCatalog'],nav),pending)
assert.equal(lab.load(['movements'],{...nav,fullCatalog:true}),pending)
console.log('PASS 2: saves, catalog and full catalog remain legacy')
assert.equal((await lab.load(['movements'],nav)).data.movements[0].qty,2)
assert.deepEqual(known,{})
await lab.load(['movements'],nav);assert.equal(known.movements,token(value))
console.log('PASS 3: repeated navigation reuses verified section')
value=[{id:'m1',qty:5}]
assert.equal((await lab.load(['movements'],nav)).data.movements[0].qty,5)
console.log('PASS 4: changed data returned')
fault={code:'42501',message:'permission denied'}
await assert.rejects(lab.load(['movements'],nav),e=>e.code==='42501')
console.log('PASS 5: permissions error does not fallback')
fault={code:'PGRST202',message:'missing unrelated_function'}
await assert.rejects(lab.load(['movements'],nav),e=>e.code==='PGRST202')
console.log('PASS 6: unrelated RPC error does not fallback')
fault={code:'PGRST202',message:'Could not find get_v2_sections_delta_lab in schema cache'}
assert.deepEqual(await lab.load(['movements'],nav),await pending)
const calls=rpcCalls;await lab.load(['movements'],nav);assert.equal(rpcCalls,calls)
console.log('PASS 7: absent candidate RPC uses existing method, no retry loop')
lab.reset();fault=null;await lab.load(['movements'],nav);assert.deepEqual(known,{})
console.log('PASS 8: reset clears session cache and circuit breaker')
const app=readFileSync(new URL('../../src/AppV2.jsx',import.meta.url),'utf8'),loader=readFileSync(new URL('../../src/lib/v2Data.js',import.meta.url),'utf8')
assert.match(app,/loadV2Sections\(missing,\{fullCatalog:full,navigation:true,session\}\)/)
assert.match(app,/latestResult=await loadV2Sections\(keys,\{fullCatalog:keys\.includes/)
assert.match(app,/logout\(\)\{resetNavigationDelta\(\)/)
assert.match(loader,/VITE_SECTION_DELTA_LAB/)
assert.match(loader,/patch_v2_sections_cas/)
console.log('PASS 9: real navigation wired, original write RPC retained')
