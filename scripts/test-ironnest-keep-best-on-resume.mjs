import assert from 'node:assert/strict'
import fs from 'node:fs'

// Entirely synthetic; never contacts Render or production orders.
const source=fs.readFileSync(new URL('../src/lib/ironnestLab.js',import.meta.url),'utf8')
  .replaceAll('import.meta.env.VITE_IRONNEST_LAB_URL','undefined')
const lab=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
const kits=Array.from({length:12},(_,i)=>({
  kitId:'kit-'+i,figure:'Demo '+i,priority:i,
  parts:[0,1].map(j=>({kitId:'kit-'+i,instanceId:'kit-'+i+'-part-'+j,
    svgText:'<svg/>',sourceWidthCm:12,sourceHeightCm:10}))
}))
const place=selected=>selected.flatMap(k=>k.parts.map(p=>({
  kitId:k.kitId,instanceId:p.instanceId,xCm:0,yCm:0,angle:0
})))
const certificate=(selected,jobId,{gap=3.8,parts=place(selected)}={})=>({
  ok:true,jobId,placements:parts,selectedKits:selected.map(k=>({kitId:k.kitId})),
  usedWidthMm:1150,
  layoutValidation:{ok:true,minimumMeasuredGapMm:gap,conflicts:0,outsidePlate:[]}
})
const json=(obj,status=200)=>new Response(JSON.stringify(obj),{
  status,headers:{'content-type':'application/json'}
})
let requests=0,server
globalThis.fetch=async(url)=>{
  assert.match(String(url),/solve-status/)
  requests++
  return json({ok:true,result:server})
}
const run=async(jobKits,fallback)=>{
  requests=0
  const selected=jobKits
  const active={
    jobId:'server-current',
    kitIds:selected.map(k=>k.kitId),jobStartedAt:Date.now(),
    fallbackResult:fallback
  }
  const result=await lab.recoverIronNestJobWithNineFallback(active,kits,{pollMs:1})
  assert.equal(requests,1,'Do not spawn a second server job on recovery')
  return result
}
const nowKits=kits.slice(2,12)
server=certificate(nowKits,'server-current')
// Prefer more complete kits, even if the original server job succeeded with ten.
const eleven=certificate(kits.slice(0,11),'already-certified-eleven')
let result=await run(nowKits,eleven)
assert.equal(result.restoredBest,true)
assert.equal(result.jobId,'already-certified-eleven')
assert.equal(result.selectedKits.length,11)
assert.equal(result.placements.length,22)

// When both have ten kits, protect urgent work even if the latest job is narrower.
const urgentTen=certificate(kits.slice(0,10),'urgent-ten')
result=await run(nowKits,urgentTen)
assert.equal(result.jobId,'urgent-ten')
assert.equal(result.selectedKits.length,10)

// Never restore an incomplete kit even when its certificate claims to be valid.
const incomplete=certificate(kits.slice(0,11),'invalid-missing',{
  parts:place(kits.slice(0,11)).slice(0,-1)
})
result=await run(nowKits,incomplete)
assert.equal(result.jobId,'server-current')
assert.equal(result.selectedKits.length,10)

// A noncompliant gap is never restored.
const tight=certificate(kits.slice(0,11),'invalid-gap',{gap:1.8})
result=await run(nowKits,tight)
assert.equal(result.jobId,'server-current')

// The server must report matching kit ID for each component.
const wrong=place(kits.slice(0,10))
wrong[0]={...wrong[0],kitId:'other'}
assert.equal(lab.isCertifiedCompleteKitResult(certificate(kits.slice(0,10),'wrong-kit',{
  parts:wrong
}),kits.slice(0,10)),false)
assert.equal(lab.isCertifiedCompleteKitResult(urgentTen,kits.slice(0,10)),true)
console.log('OK: resumed IronNest retains larger/urgent certified plate and rejects partial or unsafe incumbents')
