import assert from 'node:assert/strict'
import fs from 'node:fs'

// Run a real async IronNest frontend workflow against a fake HTTP lab.
// No connection to Render, Supabase, or customer data.
const source=fs.readFileSync(new URL('../src/lib/ironnestLab.js',import.meta.url),'utf8')
  .replaceAll('import.meta.env.VITE_IRONNEST_LAB_URL','undefined')
const lab=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
const motor=fs.readFileSync(new URL('../src/pages/MotorDefinitivo.jsx',import.meta.url),'utf8')
assert.match(source,/const targets=\[\.\.\.new Set\(\[baseTarget,\.\.\.\[9,8,7,6,5,4,3,2,1\]/)
assert.match(motor,/data\.fallbackUsed===true/)
assert.match(motor,/reducedBase.*?`IronNest/)
assert.match(motor,/plan\.warning/)
assert.match(motor,/registerPlan\(plan\)/)
assert.match(motor,/if\(!String\(plan\.status\|\|''\)\.startsWith\('CERTIFICADO'\)/)
assert.match(source,/NINE_FALLBACK_RESERVE_MS=200000/)
assert.match(source,/MAX_TOTAL_SOLVE_MS-reserve-/)
assert.match(motor,/\{!busy&&plans\.filter/)
assert.match(motor,/\{busy&&<tr>/)

const kits=Array.from({length:12},(_,i)=>({
 kitId:'kit'+i,figure:'Synthetic'+i,priority:i,
 parts:[0,1].map(j=>({kitId:'kit'+i,instanceId:'kit'+i+'-piece'+j,
 svgText:'<svg/>',sourceWidthCm:i>=10?5:15+i,sourceHeightCm:10}))
}))
let mode,starts,getCount,simulatedNow=0
const realNow=Date.now
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}})
const placements=(batch)=>batch.flatMap(k=>k.parts.map(p=>({
 kitId:k.kitId,instanceId:p.instanceId,xCm:0,yCm:0,angle:0
})))
globalThis.fetch=async(url,options={})=>{
 if(String(url).includes('/ironnest/solve-start')&&options.method==='POST'){
  const payload=JSON.parse(options.body)
  const jobId='fake-'+starts.length
  starts.push(payload.kits)
  return json({ok:true,jobId},202)
 }
 if(String(url).includes('/ironnest/solve-status')){
  getCount++
  const id=new URL(url).searchParams.get('id')
  const batch=starts[Number(id.slice(5))]
  if(mode==='transient'){simulatedNow+=1200001;return new Response('<html>gateway unavailable</html>',{status:503})}
  const ten=batch.length===10
  if(mode==='budget'&&ten)simulatedNow+=130000
  if(ten&&(mode==='nine'||mode==='budget'||mode==='incomplete'||(mode==='grow'&&!starts.some(k=>k.length===9)))){
   return json({ok:false,result:{ok:false,error:'IronNest acomodo 19 piezas, pero faltaron 1. No se registro ninguna placa.'}},422)
  }
  const pieces=placements(batch)
  const received=mode==='incomplete'&&batch.length===9?pieces.slice(0,-1):pieces
  return json({ok:true,result:{ok:true,placements:received,layoutValidation:{ok:true,minimumMeasuredGapMm:3.5,conflicts:0,outsidePlate:[]},geometricOccupancyPct:74}},200)
 }
 throw new Error('Unexpected synthetic fetch '+url)
}
async function testScenario(name){
 mode=name;starts=[];getCount=0
 simulatedNow=10000
 Date.now=['budget','transient'].includes(name)?()=>simulatedNow:realNow
 try{
  const result=await lab.solveCompleteKitsWithIronNestLab(kits,{targetComplete:10,maxGrowth:name==='budget'?9:10,pollMs:1})
  if(name==='incomplete'||name==='transient')throw new Error('Unsafe scenario unexpectedly succeeded')
  const expected=name==='nine'||name==='budget'?9:10
  assert.equal(result.selectedKits.length,expected)
  assert.equal(result.fallbackUsed,name==='nine'||name==='budget')
  assert.equal(result.placements.length,expected*2)
  assert.equal(result.layoutValidation.ok,true)
  assert.equal(result.requestedComplete,10)
  if(name==='nine')assert.ok(starts.some(b=>b.length===10)&&starts.some(b=>b.length===9))
  if(name==='budget'){assert.equal(starts.filter(b=>b.length===10).length,2,'Two ten-kit attempts must leave time for 9');assert.ok(starts.some(b=>b.length===9),'The nine-kit fallback was never attempted');assert.ok(simulatedNow-10000<480000,'Solver budget exceeded')}
  if(name==='full')assert.ok(starts.every(b=>b.length===10))
  if(name==='grow')assert.ok(starts.some(b=>b.length===9)&&starts.filter(b=>b.length===10).length>=2)
 }catch(error){
  if(name==='transient'){assert.match(String(error.message),/respuesta transitoria/);assert.ok(starts.every(k=>k.length===10));return}
  if(name==='incomplete'){assert.match(String(error.message),/piezas incompletas/);return}
  throw error
 }
}
await testScenario('full')
await testScenario('nine')
await testScenario('budget')
await testScenario('grow')
await testScenario('transient')
await testScenario('incomplete')
// A slow status response and a temporary gateway interruption must keep
// polling the *same* job. Once it actually fails, use a smaller certified lot.
starts=[];getCount=0;simulatedNow=10000
Date.now=()=>simulatedNow
const oldFetch=globalThis.fetch
const seen=[]
let progress=[]
globalThis.fetch=async(url,opts={})=>{
 if(String(url).includes('/solve-start'))return oldFetch(url,opts)
 const id=new URL(url).searchParams.get('id')
 seen.push(id)
 if(id==='fake-0'){
  if(seen.length===1){simulatedNow+=140000;return json({ok:true,status:'working'},202)}
  if(seen.length===2){simulatedNow+=150000;return new Response('<html>gateway unavailable</html>',{status:503})}
  if(seen.length===3){simulatedNow+=200000;throw new TypeError('Failed to fetch')}
  return json({ok:false,result:{ok:false,error:'IronNest acomodo 18 piezas, pero faltaron 2. No se registro ninguna placa.'}},422)
 }
 return oldFetch(url,opts)
}
mode='full'
const recovered=await lab.solveCompleteKitsWithIronNestLab(kits,{targetComplete:10,maxGrowth:9,pollMs:1,onProgress:p=>progress.push(p.stage)})
assert.deepEqual(seen.slice(0,4),Array(4).fill('fake-0'))
assert.deepEqual(starts.map(b=>b.length),[10,9])
assert.equal(recovered.selectedKits.length,9)
assert.ok(recovered.fallbackUsed)
assert.ok(progress.some(s=>s.includes('reconectando automáticamente')))
assert.ok(progress.some(s=>s.includes('cálculo sigue activo')))
assert.ok(simulatedNow>=500000,'must exercise the exhausted normal search budget')
console.log('PASS: late job, temporary 503, failed fetch, same ID, terminal failure, reduced certified batch')

// Restarted view resumes status for same ID without a new POST.
let checks=0
globalThis.fetch=async(url,opts={})=>{
 assert.ok(String(url).includes('solve-status'))
 assert.equal(new URL(url).searchParams.get('id'),'existing-job')
 if(++checks===1)return json({ok:false,error:'temporarily unavailable'},503)
 return json({ok:true,result:{ok:true,placements:[],layoutValidation:{ok:true}}})
}
const resumed=await lab.resumeIronNestLabJob('existing-job',{pollMs:1,startedAt:simulatedNow,timeoutMs:60000})
assert.equal(resumed.jobId,'existing-job')
assert.equal(checks,2)
globalThis.fetch=oldFetch
Date.now=realNow
assert.match(motor,/Continuar trabajo/)
assert.match(motor,/await generateAutomatic\(multiplier,\{reducedTarget:/)
assert.match(motor,/fallbackKits.length>=1/)
console.log('OK: IronNest certified 10, reserved time for certified 9, recover 10, reject transient and partial pieces')


// Real fast-mode timeout is an HTTP 200 terminal error. Never replace a
// running job or reattempt growth after a timeout on the larger size.
const timeoutReply=id=>json({jobId:id,ok:false,status:'error',result:{ok:false,error:'IronNest supero 65 segundos'}})
for(const failAt of [10,9,11]){
 starts=[];mode='full'
 let polls=0
 globalThis.fetch=async(url,opts={})=>{
  if(String(url).includes('/solve-start'))return oldFetch(url,opts)
  const id=new URL(url).searchParams.get('id')
  if(!polls++)return json({ok:true,status:'running',jobId:id},202)
  if(starts.at(-1).length>=failAt)return timeoutReply(id)
  return oldFetch(url,opts)
 }
 const plate=await lab.solveCompleteKitsWithIronNestLab(kits,{pollMs:1,maxGrowth:12})
 assert.deepEqual(starts.map(b=>b.length),failAt===11?[10,11]:failAt===10?[10,9]:[10,9,8])
 assert.equal(plate.selectedKits.length,failAt-1)
 assert.equal(plate.placements.length,2*(failAt-1))
}
globalThis.fetch=async()=>timeoutReply('resumed')
await assert.rejects(lab.resumeIronNestLabJob('resumed'),e=>e.code==='IRONNEST_SOLVER_TIMEOUT')
await assert.rejects(lab.resumeIronNestLabJob('other'),e=>!e.code)
assert.equal(motor.split('IronNest finalizó sin una placa certificada').length-1,2)
globalThis.fetch=oldFetch
console.log('PASS: terminal 65s timeout, reduced batches, retained base, recovery and final status')

const twenty=Array.from({length:20},(_,i)=>({
 kitId:'g'+i,figure:'Shape'+i,priority:i,date:'2026-12-22',
 parts:[0,1].map(j=>({kitId:'g'+i,instanceId:'g'+i+'-'+j,sourceWidthCm:30-i,sourceHeightCm:10,svgText:'<svg/>'}))
}))
const production=(items,options={})=>lab.solveCompleteKitsWithIronNestLab(items,{preferNine:true,maxGrowth:9,pollMs:1,...options})
starts=[];mode='full'
let failedNine=false
globalThis.fetch=async (url,opts={})=>{
 if(String(url).includes('/solve-start'))return oldFetch(url,opts)
 const id=new URL(url).searchParams.get('id')
 if(starts.at(-1).length===10||!failedNine){
  if(starts.at(-1).length===9)failedNine=true
  return timeoutReply(id)
 }
 return oldFetch(url,opts)
}
const nine=await production(twenty)
assert.deepEqual(starts.map(b=>b.length),[10,9,9])
assert.equal(nine.selectedKits.length,9)
assert.equal(nine.placements.length,18)
assert.equal(starts[1][0].kitId,'g19')
assert.notDeepEqual(starts[1].map(k=>k.kitId).sort(),starts[2].map(k=>k.kitId).sort())
starts=[]
globalThis.fetch=async(url,opts={})=>{
 if(String(url).includes('/solve-start'))return oldFetch(url,opts)
 if(starts.at(-1).length>7)return timeoutReply(new URL(url).searchParams.get('id'))
 return oldFetch(url,opts)
}
await assert.rejects(production(twenty),e=>e.code==='NINE_UNCONFIRMED')
assert.ok(starts.every(b=>b.length>=9))
starts=[]
assert.equal((await production(twenty,{preferNine:false,targetComplete:8,maxGrowth:8})).selectedKits.length,7)
assert.deepEqual(starts.map(b=>b.length),[8,7])
starts=[]
assert.equal((await production(twenty.slice(0,6))).selectedKits.length,6)
starts=[]
const dated=twenty.map((k,i)=>i<10?k:{...k,date:'2026-12-24'})
await assert.rejects(production(dated),e=>e.code==='NINE_UNCONFIRMED')
assert.ok(starts.every(b=>b.every(k=>k.date==='2026-12-22')))
assert.match(motor,/preferNine:!allowSmaller/)
assert.match(motor,/Probar con 8 o menos/)
globalThis.fetch=oldFetch
console.log('PASS: 20 pending, compact nine retry, explicit smaller plates, seven before six, small final demand, dispatch priority')

// Identical copies from one dispatch must not consume every retry.
starts=[]
const copies=twenty.map(k=>({...k,figure:'Repeat',parts:k.parts.map(p=>({...p,sourceWidthCm:40}))}))
globalThis.fetch=async(url,opts={})=>String(url).includes('/solve-start')?oldFetch(url,opts):timeoutReply(new URL(url).searchParams.get('id'))
await assert.rejects(production(copies,{targetComplete:9,searchSeed:42}),e=>e.code==='NINE_UNCONFIRMED')
assert.deepEqual(starts.map(b=>b.length),[9])
globalThis.fetch=oldFetch
starts=[]
const rectangles=twenty.slice(0,9).map(k=>({...k,parts:k.parts.map((p,i)=>({...p,role:i?'tapa':'base',sourceWidthCm:18,sourceHeightCm:14}))}))
const stages=[]
const result9=await production(rectangles,{targetComplete:9,onProgress:p=>stages.push(p.stage)})
assert.ok(stages.some(s=>s?.includes('distribución por medidas')))
assert.equal(result9.placements.length,18)
assert.ok(starts[0].every(k=>k.parts[0].role==='tapa'))
assert.match(motor,/retryNine:true,reducedTarget:9/)
console.log('PASS: physical envelopes, direct nine retry, duplicate shapes')
