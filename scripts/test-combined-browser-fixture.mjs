import assert from 'node:assert/strict'
import {chromium} from 'playwright'
const browser=await chromium.launch({headless:true})
const context=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'})
const page=await context.newPage()
const calls=[],requests=[],unexpected=[],errors=[]
const fakeOrigin='https://example.supabase.co'
const user={id:'00000000-0000-0000-0000-000000000001',aud:'authenticated',role:'authenticated',email:'test@example.invalid',app_metadata:{provider:'email'},user_metadata:{},created_at:'2026-01-01T00:00:00Z'}
const jwt=[{alg:'HS256',typ:'JWT'},{sub:user.id,aud:'authenticated',role:'authenticated',exp:Math.floor(Date.now()/1000)+86400,iat:Math.floor(Date.now()/1000),session_id:'00000000-0000-0000-0000-000000000002'}].map(x=>Buffer.from(JSON.stringify(x)).toString('base64url')).join('.')+'.fake'
const session={access_token:jwt,refresh_token:'fixture-refresh',expires_in:86400,expires_at:Math.floor(Date.now()/1000)+86400,token_type:'bearer',user}
const fields={orders:[],movements:[],stockMin:{},figures:['Mate'],cutBatches:[],clients:[],quotes:[],productionClosedDates:[],customerCatalog:[{id:'fake-p1',name:'Mate',category:'Carameleras',active:true,priceUnit:6000,measure:'5x5'}]}
let changed=false
const rev=k=>changed&&k==='orders'?'2026-12-05T12:00:01Z':'2026-12-05T12:00:00Z'
const token=k=>(k==='orders'&&changed?'b':'a').repeat(64)
const response=(route,body,status=200)=>route.fulfill({status,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS'},body:JSON.stringify(body)})
await context.route('**/*',async route=>{
 const req=route.request(),url=new URL(req.url())
 if(url.origin==='http://127.0.0.1:4173')return route.continue()
 if(url.origin!==fakeOrigin){unexpected.push(url.origin+url.pathname);return route.abort()}
 if(req.method()==='OPTIONS')return response(route,{})
 const p=url.pathname
 calls.push(p)
 if(p==='/auth/v1/token')return response(route,session)
 if(p==='/auth/v1/user')return response(route,user)
 const args=req.postDataJSON()||{},keys=args.p_keys||[];requests.push({p,keys})
 if(p==='/rest/v1/rpc/get_v2_section_revisions')return response(route,keys.map(k=>({section_key:k,updated_at:rev(k)})))
 if(p==='/rest/v1/rpc/get_v2_sections')return response(route,[{data:Object.fromEntries(keys.map(k=>[k,fields[k]??[]])),updated_at:rev('orders')}])
 if(['/rest/v1/rpc/get_v2_sections_delta_lab','/rest/v1/rpc/get_v2_sections_slim_lab'].includes(p)){
   return response(route,{tokens:Object.fromEntries(keys.map(k=>[k,token(k)])),revisions:Object.fromEntries(keys.map(k=>[k,rev(k)])),data:Object.fromEntries(keys.filter(k=>args.p_known?.[k]!==token(k)).map(k=>[k,fields[k]??[]]))})
 }
 unexpected.push(p);return response(route,{message:'Unexpected fixture route'},400)
})
page.on('pageerror',e=>errors.push(e.message))
await page.addInitScript(()=>{sessionStorage.setItem('polifan-traffic-pilot-v1','1');const timers=new Map(),set=window.setInterval.bind(window),clear=window.clearInterval.bind(window);window.setInterval=(fn,ms,...args)=>{const id=set(fn,ms,...args);if(ms===60000)timers.set(id,()=>fn(...args));return id};window.clearInterval=id=>{timers.delete(id);clear(id)};window.runMinuteChecks=()=>{for(const fn of timers.values())fn();return timers.size}})
try{
 await page.goto('http://127.0.0.1:4173/')
 await page.locator('input[type=email]').fill('test@example.invalid')
 await page.locator('input[type=password]').fill('fixture-password')
 await page.getByRole('button',{name:'Ingresar',exact:true}).click()
 await page.getByText('PRUEBA LOCAL DE SOLO LECTURA',{exact:false}).waitFor()
 await page.locator('.sync').filter({hasText:'Sincronizado'}).waitFor()
 await page.waitForTimeout(300)
 assert.equal(await page.locator('nav').getByText('Generar placas',{exact:false}).count(),0)
 assert.equal(await page.locator('nav').getByText('Solicitudes web',{exact:false}).count(),0)
 const dataCalls=()=>calls.filter(p=>p.startsWith('/rest/v1/')).length
 const before=dataCalls(),beforePaths=calls.length
 // Simulate browser visibility changes without changing the real clock or contacting a server.
 await page.evaluate(()=>{
   const now=Date.now.bind(Date);let offset=0,hidden=false
   Date.now=()=>now()+offset
   Object.defineProperty(document,'hidden',{configurable:true,get:()=>hidden})
   Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>hidden?'hidden':'visible'})
   window.testVisibility=(h,ms=0)=>{offset+=ms;hidden=h;document.dispatchEvent(new Event('visibilitychange'))}
   window.testVisibility(true);window.testVisibility(false,5000)
 })
 await page.waitForTimeout(350)
 assert.equal(dataCalls(),before,'short tab switch sent data requests: '+JSON.stringify(calls.slice(beforePaths)))
 assert.equal(await page.getByText('Preparando tu espacio de trabajo',{exact:true}).count(),0)
 console.log('PASS: real Chromium app remains mounted after short simulated tab switch, zero data requests')
 changed=true
 await page.evaluate(()=>{window.testVisibility(true);window.testVisibility(false,121000)})
 await page.getByRole('button',{name:'Actualizar · cambios disponibles'}).waitFor()
 assert.equal(dataCalls(),before+1,'long absence must only check revisions')
 assert.equal(calls.at(-1),'/rest/v1/rpc/get_v2_section_revisions')
 assert.ok(!calls.includes('/rest/v1/app_state'),'hidden full-state download detected')
 assert.equal(await page.getByText('Preparando tu espacio de trabajo',{exact:true}).count(),0)
 console.log('PASS: long simulated absence detects changes with one metadata request and no boot screen')
 await page.locator('nav button').filter({hasText:'Nuevo pedido'}).click()
 await page.locator('.sync').filter({hasText:'Sincronizado'}).waitFor()
 await page.waitForTimeout(300)
 assert.ok(calls.includes('/rest/v1/rpc/get_v2_sections_slim_lab'),'new order must request slim catalog')
 console.log('PASS: actual new-order navigation uses the slim catalog fixture')
 await page.locator('nav button').filter({hasText:'Para cortar'}).click()
 await page.locator('.sync').filter({hasText:'Sincronizado'}).waitFor()
 await page.waitForTimeout(300)
 const beforeCut=dataCalls(),beforeCutRequests=requests.length
 assert.equal(await page.evaluate(()=>window.runMinuteChecks()),1,'one parent cut poll')
 await page.waitForTimeout(300)
 assert.equal(dataCalls(),beforeCut+1,'unchanged cut must only read revisions')
 assert.equal(requests.at(-1).p,'/rest/v1/rpc/get_v2_section_revisions')
 await page.evaluate(()=>{window.testVisibility(true);window.runMinuteChecks()})
 await page.waitForTimeout(300)
 assert.equal(dataCalls(),beforeCut+1,'hidden cut must not poll')
 changed=false
 await page.evaluate(()=>{window.testVisibility(false,1000);window.runMinuteChecks()})
 await page.waitForFunction(()=>document.querySelector('.sync')?.textContent==='Sincronizado')
 await page.waitForTimeout(450)
 const deltaReads=requests.slice(beforeCutRequests).filter(r=>r.p.endsWith('_delta_lab'))
 assert.equal(deltaReads.length,1,'only one changed section request')
 assert.deepEqual(deltaReads[0].keys,['orders'])
 console.log('PASS: cut minute poll metadata only, hidden tab zero requests, changed orders refreshed alone')
 assert.deepEqual(errors,[],'uncaught browser errors')
 assert.deepEqual(unexpected,[],'unexpected external requests were blocked')
 console.log('PASS: no production requests, no remote motor and no writes')
}catch(e){console.error('Fixture request paths:',JSON.stringify(calls),'unexpected:',JSON.stringify(unexpected),'browser errors:',JSON.stringify(errors));throw e}finally{await browser.close()}
