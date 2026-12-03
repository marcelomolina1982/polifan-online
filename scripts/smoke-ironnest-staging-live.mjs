// Live staging smoke with synthetic rectangles ONLY. Never send customer SVGs.
// This tool does not touch the production domain, orders, stock, or cutting.
import assert from 'node:assert/strict'

const base='https://polifan-motor-1230-bench-v2.onrender.com'
const allowed=new URL(base)
assert.equal(allowed.hostname,'polifan-motor-1230-bench-v2.onrender.com')
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function request(path,options={}){
  const url=new URL(path,base)
  assert.equal(url.origin,allowed.origin)
  const res=await fetch(url,{
    signal:AbortSignal.timeout(25000),
    headers:{Accept:'application/json',...options.headers},
    ...options
  })
  const text=await res.text()
  let json
  try{json=JSON.parse(text)}
  catch{throw Error('Non-JSON response '+res.status+' '+text.slice(0,160))}
  return {status:res.status,json,headers:res.headers}
}

let health
for(let i=0;i<10;i++){
  try{
    health=await request('/ironnest-health')
    if(health.status===200&&health.json.ok===true)break
  }catch(err){
    console.log('Staging cold-start check '+(i+1)+': '+err.message)
  }
  await delay(4000)
}
assert.equal(health?.status,200,'Staging health did not become ready')
assert.equal(health.json.ok,true)
assert.deepEqual(health.json.workspaceMm,[1230,580])
assert.ok(Number(health.json.gapMm)>=3)
console.log('STAGING_HEALTH_OK',JSON.stringify({
  engine:health.json.engine,gapMm:health.json.gapMm,
  workspaceMm:health.json.workspaceMm,
  cors:health.headers.get('access-control-allow-origin')
}))

const svg='<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="60mm" viewBox="0 0 60 60"><path d="M0,0 L60,0 L60,60 L0,60 Z"/></svg>'
const kits=Array.from({length:2},(_,i)=>({
  kitId:'staging-synthetic-'+i,figure:'Synth '+i,
  parts:[0,1].map(j=>({
    kitId:'staging-synthetic-'+i,
    instanceId:'staging-synthetic-'+i+'-'+j,
    sourceWidthCm:6,sourceHeightCm:6,
    svgText:svg,allowRotate:true
  }))
}))
const expected=new Map(kits.flatMap(k=>k.parts.map(p=>[p.instanceId,k.kitId])))
let certifiedSeed=null
for(const mode of ['fast','compact']){
  const started=await request('/ironnest/solve-start',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({kits,optimizationMode:mode})
  })
  assert.equal(started.status,202,JSON.stringify(started.json))
  assert.equal(started.json.ok,true)
  assert.ok(started.json.jobId)
  let done
  const beginning=Date.now()
  for(let step=0;step<80;step++){
    await delay(1500)
    done=await request('/ironnest/solve-status?id='+encodeURIComponent(started.json.jobId))
    if(done.status!==202)break
  }
  assert.equal(done.status,200,JSON.stringify(done.json))
  assert.equal(done.json.ok,true,JSON.stringify(done.json))
  const result=done.json.result
  assert.equal(result.ok,true,JSON.stringify(result))
  assert.equal(result.optimizationMode,mode)
  assert.equal(result.layoutValidation?.ok,true)
  assert.equal(result.placements?.length,4)
  assert.ok(Number(result.layoutValidation.minimumMeasuredGapMm)>=3)
  const ids=new Set()
  for(const p of result.placements){
    assert.equal(expected.get(p.instanceId),p.kitId)
    assert.ok(!ids.has(p.instanceId))
    ids.add(p.instanceId)
  }
  assert.equal(ids.size,4)
  if(mode==='fast')certifiedSeed=result.placements
  console.log('STAGING_SOLVE_OK',JSON.stringify({
    mode,completeKits:2,pieces:ids.size,
    gapMm:result.layoutValidation.minimumMeasuredGapMm,
    elapsedSeconds:Number(((Date.now()-beginning)/1000).toFixed(2)),
    geometricOccupancyPct:result.geometricOccupancyPct
  }))
}

 
// The new incremental endpoint must accept a certified 2-kit incumbent and
// add BOTH base and lid of a third figure without redoing the global solver.
// Synthetic paths only, no customer data, no production requests.
assert.ok(Array.isArray(certifiedSeed)&&certifiedSeed.length===4)
const third={
  kitId:'staging-synthetic-new',figure:'Third synthetic figure',
  parts:[0,1].map(j=>({
    kitId:'staging-synthetic-new',
    instanceId:'staging-synthetic-new-'+j,
    sourceWidthCm:4,sourceHeightCm:4,
    svgText:svg,allowRotate:true
  }))
}
const batch=[...kits,third]
const beginning=Date.now()
const start=await request('/ironnest/solve-start',{
  method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({
    optimizationMode:'fast',kits:batch,incrementalOnly:true,
    incumbentPlacements:certifiedSeed
  })
})
assert.equal(start.status,202,JSON.stringify(start.json))
let finished
for(let t=0;t<40;t++){
  await delay(1000)
  finished=await request('/ironnest/solve-status?id='+encodeURIComponent(start.json.jobId))
  if(finished.status!==202)break
}
assert.equal(finished.status,200,JSON.stringify(finished?.json))
assert.equal(finished.json.ok,true,JSON.stringify(finished?.json))
const extra=finished.json.result
assert.equal(extra?.ok,true)
assert.equal(extra.layoutValidation?.ok,true)
assert.equal(extra.placements?.length,6)
assert.ok(Number(extra.layoutValidation?.minimumMeasuredGapMm)>=3)
const expectedAll=new Set(batch.flatMap(k=>k.parts.map(p=>p.instanceId)))
assert.deepEqual(new Set(extra.placements.map(p=>p.instanceId)),expectedAll)
assert.equal(extra.placements.filter(p=>p.kitId==='staging-synthetic-new').length,2)
console.log('STAGING_INCREMENTAL_OK',JSON.stringify({
  fromKits:2,toKits:3,certifiedParts:6,gapMm:extra.layoutValidation.minimumMeasuredGapMm,
  seconds:Number(((Date.now()-beginning)/1000).toFixed(2))
}))
