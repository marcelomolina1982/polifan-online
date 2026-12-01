import assert from 'node:assert/strict'
import fs from 'node:fs'

const raw=fs.readFileSync(new URL('../src/lib/ironnestLab.js',import.meta.url),'utf8')
  .replaceAll('import.meta.env.VITE_IRONNEST_LAB_URL','undefined')
const lab=await import('data:text/javascript;base64,'+Buffer.from(raw).toString('base64'))
const kits=Array.from({length:15},(_,i)=>({
  kitId:'kit'+i,figure:'Figure'+i,priority:i,
  parts:[0,1].map(j=>({
    kitId:'kit'+i,instanceId:`kit${i}-part${j}`,
    svgText:'<svg/>',sourceWidthCm:i<10?18+i:5+i/5,sourceHeightCm:8
  }))
}))
const variants=lab.uniqueKitVariants(kits,10,{explore:true})
const original=new Set(variants[0].kits.map(k=>k.kitId))
const alternative=variants.find(v=>v.kits.some(k=>!original.has(k.kitId)))
assert.ok(alternative,'Need a different candidate baseline')
const discarded=variants[0].kits.find(k=>!alternative.kits.some(x=>x.kitId===k.kitId))?.kitId
assert.ok(discarded,'Need an original figure absent from the alternate base')

const batches=[]
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'content-type':'application/json'}})
globalThis.fetch=async(url,options={})=>{
  if(String(url).includes('/ironnest/solve-start')){
    const batch=JSON.parse(options.body).kits
    batches.push(batch)
    return json({ok:true,jobId:'mock-'+(batches.length-1)},202)
  }
  if(String(url).includes('/ironnest/solve-status')){
    const id=Number(new URL(url).searchParams.get('id').slice(5))
    const batch=batches[id],ids=new Set(batch.map(k=>k.kitId))
    // Base with first ten kits cannot grow, but alternate ten-kit base can.
    if(batch.length>11||batch.length===11&&ids.has(discarded))
      return json({ok:false,result:{ok:false,error:'IronNest acomodo 21 piezas, pero faltaron 1.'}},422)
    const placements=batch.flatMap(k=>k.parts.map(p=>({
      kitId:k.kitId,instanceId:p.instanceId,xCm:0,yCm:0,angle:0
    })))
    return json({ok:true,result:{ok:true,placements,usedWidthMm:batch.length===11?800:1150,
      layoutValidation:{ok:true,minimumMeasuredGapMm:3.1,conflicts:0,outsidePlate:[]},
      geometricOccupancyPct:70}},200)
  }
  throw new Error('Unexpected request')
}
const result=await lab.solveCompleteKitsWithIronNestLab(kits,{
  optimizationMode:'compact',targetComplete:10,maxGrowth:11,pollMs:1
})
assert.equal(result.selectedKits.length,11,'Compact should rebase and find an eleventh whole figure')
assert.equal(result.placements.length,22,'Never accept half a figure')
assert.equal(result.layoutValidation.minimumMeasuredGapMm,3.1)
assert.ok(!result.selectedKits.some(k=>k.kitId===discarded),'Rebase must replace incompatible figure')
assert.ok(batches.some(b=>b.length===10&&b.every(k=>original.has(k.kitId))))
assert.ok(batches.some(b=>b.length===10&&!b.some(k=>k.kitId===discarded)))
assert.ok(batches.some(b=>b.length===11&&!b.some(k=>k.kitId===discarded)))
console.log('OK: compact rebases stalled ten-kit layout and grows to eleven fully validated figures')
