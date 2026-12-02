import assert from 'node:assert/strict'
import fs from 'node:fs'

// Mock ONLY the API transport; geometry certification and kit accounting
// stay in the experimental client. No private customer files or real jobs.
const raw=fs.readFileSync(new URL('../src/lib/ironnestLab.js',import.meta.url),'utf8')
  .replaceAll('import.meta.env.VITE_IRONNEST_LAB_URL','undefined')
const lab=await import('data:text/javascript;base64,'+Buffer.from(raw).toString('base64'))
const kits=Array.from({length:18},(_,i)=>({
  kitId:'kit-'+i,figure:'Synthetic '+i,priority:i,
  parts:[0,1].map(j=>({kitId:'kit-'+i,instanceId:'kit-'+i+'-part-'+j,
    svgText:'<svg/>',sourceWidthCm:7,sourceHeightCm:12}))
}))
let starts=[],allowDirect=true
const json=(data,code=200)=>new Response(JSON.stringify(data),{
  status:code,headers:{'content-type':'application/json'}
})
globalThis.fetch=async(url,options={})=>{
  if(String(url).includes('/ironnest/solve-start')){
    const batch=JSON.parse(options.body).kits
    starts.push(batch)
    return json({ok:true,jobId:'mock-'+(starts.length-1)},202)
  }
  if(String(url).includes('/ironnest/solve-status')){
    const index=Number(new URL(url).searchParams.get('id').slice(5))
    const batch=starts[index]
    if(batch.length!==10&&!(allowDirect&&batch.length===18)){
      return json({ok:false,result:{ok:false,error:'IronNest acomodo 21 piezas, pero faltaron 1.'}},422)
    }
    const placements=batch.flatMap(k=>k.parts.map(p=>({
      kitId:k.kitId,instanceId:p.instanceId,xCm:0,yCm:0,angle:0
    })))
    return json({ok:true,result:{ok:true,placements,usedWidthMm:1219,
      layoutValidation:{ok:true,minimumMeasuredGapMm:4.4,conflicts:0,outsidePlate:[]},
      geometricOccupancyPct:69}},200)
  }
  throw new Error('Unexpected API path')
}
let found=await lab.solveCompleteKitsWithIronNestLab(kits,{
  optimizationMode:'compact',targetComplete:10,maxGrowth:18,pollMs:1
})
assert.equal(found.selectedKits.length,18,'Compact should accept a direct fully certified 18-kit batch')
assert.equal(found.placements.length,36)
assert.equal(found.layoutValidation.minimumMeasuredGapMm,4.4)
assert.deepEqual(starts.slice(0,2).map(s=>s.length),[10,18],
  'Try a certified base of ten, then eighteen without six intermediate service jobs')
assert.equal(new Set(found.selectedKits.map(k=>k.kitId)).size,18)

starts=[];allowDirect=false
found=await lab.solveCompleteKitsWithIronNestLab(kits,{
  optimizationMode:'compact',targetComplete:10,maxGrowth:18,pollMs:1
})
assert.equal(found.selectedKits.length,10,'If 18 cannot be certified, preserve the valid 10-kit fallback')
assert.equal(found.placements.length,20)
assert.ok(starts.some(b=>b.length===18),'Direct attempt should be offered before gradual fallback')
assert.ok(starts.some(b=>b.length===11),'Gradual search should remain available after the jump fails')
assert.equal(found.layoutValidation.minimumMeasuredGapMm,4.4)

console.log('OK: compact 18-kit shortcut certifies 36 parts, retains urgent 10 on failure, then tests gradual growth')
