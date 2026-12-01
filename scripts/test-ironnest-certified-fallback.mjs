import assert from 'node:assert/strict'
import fs from 'node:fs'

// Run a real async IronNest frontend workflow against a fake HTTP lab.
// No connection to Render, Supabase, or customer data.
const source=fs.readFileSync(new URL('../src/lib/ironnestLab.js',import.meta.url),'utf8')
  .replaceAll('import.meta.env.VITE_IRONNEST_LAB_URL','undefined')
const lab=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
const motor=fs.readFileSync(new URL('../src/pages/MotorDefinitivo.jsx',import.meta.url),'utf8')
assert.match(source,/fallbackVariants=uniqueKitVariants\(ordered,9\)/)
assert.match(motor,/data\.fallbackUsed===true/)
assert.match(motor,/reducedBase.*?'IronNest/)
assert.match(motor,/plan\.warning/)
assert.match(motor,/registerPlan\(plan\)/)
assert.match(motor,/if\(!String\(plan\.status\|\|''\)\.startsWith\('CERTIFICADO'\)/)
assert.match(source,/NINE_FALLBACK_RESERVE_MS=200000/)
assert.match(source,/MAX_TOTAL_SOLVE_MS-reserved-/)
assert.match(motor,/\{!busy&&plans\.filter/)
assert.match(motor,/\{busy&&<tr>/)
assert.match(motor,/recoverIronNestJobWithNineFallback\(active,industrial\.kits/)
assert.match(source,/export async function recoverIronNestJobWithNineFallback/)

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
  if(mode==='transient')return new Response('<html>gateway unavailable</html>',{status:503})
  const ten=batch.length===10
  if(mode==='budget'&&ten)simulatedNow+=130000
  if(ten&&(mode==='nine'||mode==='budget'||mode==='incomplete'||(mode==='grow'&&!starts.some(k=>k.length===9)))){
   return json({ok:false,result:{ok:false,error:'IronNest acomodo 19 piezas, pero faltaron 1. No se registro ninguna placa.'}},422)
  }
  const pieces=placements(batch)
  const received=(mode==='incomplete'&&batch.length===9)||(mode==='recoveredpartial'&&batch.length===10)?pieces.slice(0,-1):pieces
  return json({ok:true,result:{ok:true,placements:received,layoutValidation:{ok:true,minimumMeasuredGapMm:3.5,conflicts:0,outsidePlate:[]},geometricOccupancyPct:74}},200)
 }
 throw new Error('Unexpected synthetic fetch '+url)
}
async function testScenario(name){
 mode=name;starts=[];getCount=0
 simulatedNow=10000
 Date.now=name==='budget'?()=>simulatedNow:realNow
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
// A page reload no longer abandons the nine-complete-kit fallback when
// the resumed ten-kit server job reports that one of its pieces did not fit.
async function testRecoveredJob(name){
  mode=name;starts=[kits.slice(0,10)];getCount=0
  const active={jobId:'fake-0',kitIds:kits.slice(0,10).map(k=>k.kitId),startedAt:Date.now(),jobStartedAt:Date.now()}
  const newJobs=[]
  try{
    const result=await lab.recoverIronNestJobWithNineFallback(active,kits,{
      pollMs:1,onJobStarted:job=>newJobs.push(job)
    })
    if(name==='transient'||name==='incomplete')throw new Error('Unsafe recovery accepted')
    const fallback=name==='nine'||name==='recoveredpartial'
    assert.equal(result.recoveredNine,fallback)
    assert.equal(result.placements.length,fallback?18:20)
    assert.equal(result.layoutValidation.ok,true)
    assert.equal(starts.some(batch=>batch.length===9),fallback)
    if(fallback)assert.ok(newJobs.some(job=>job.kitIds.length===9))
  }catch(error){
    if(name==='transient'){
      assert.match(String(error.message),/respuesta transitoria/)
      assert.equal(starts.length,1,'No duplicate job after transient error')
      return
    }
    if(name==='incomplete'){
      assert.match(String(error.message),/piezas incompletas/)
      return
    }
    throw error
  }
}
await testRecoveredJob('full')
await testRecoveredJob('nine')
await testRecoveredJob('recoveredpartial')
await testRecoveredJob('transient')
await testRecoveredJob('incomplete')
Date.now=realNow
console.log('OK: IronNest certified 10, reserved time for certified 9, recover 10, reject transient and partial pieces')
