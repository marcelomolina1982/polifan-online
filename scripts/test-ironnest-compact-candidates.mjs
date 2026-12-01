import assert from 'node:assert/strict'
import fs from 'node:fs'

const source=fs.readFileSync(new URL('../src/lib/ironnestLab.js',import.meta.url),'utf8')
  .replaceAll('import.meta.env.VITE_IRONNEST_LAB_URL','undefined')
const lab=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))

const kits=Array.from({length:20},(_,i)=>({
  kitId:'figure-'+i,figure:'Figura '+i,priority:i,
  parts:[0,1].map(j=>({
    kitId:'figure-'+i,instanceId:`figure-${i}-part-${j}`,
    svgText:'<svg/>',sourceWidthCm:i<10?17+i:7+i/4,sourceHeightCm:9
  }))
}))
const first=lab.uniqueKitVariants(kits,10)
const explored=lab.uniqueKitVariants(kits,10,{explore:true})
assert.ok(explored.length>first.length,'Compact should try more subsets than standard')
assert.deepEqual(first.map(v=>v.key),explored.filter(v=>first.some(f=>f.key===v.key)).map(v=>v.key),
  'All standard candidates should remain eligible')
for(const v of explored){
  assert.equal(v.kits.length,10,'Every variant must have ten complete figures')
  assert.equal(new Set(v.kits.map(k=>k.kitId)).size,10,'No repeated kits')
  assert.ok(v.kits.flatMap(k=>k.parts).length<=60,'Backend hard limit')
}
const alternative=explored.find(v=>!first.some(f=>f.key===v.key))
assert.ok(alternative,'Need a genuinely different mix of ten figures')
const chosen=new Set(alternative.kits.map(k=>k.kitId))
const starts=[]
const json=(data,code=200)=>new Response(JSON.stringify(data),{status:code,headers:{'content-type':'application/json'}})
globalThis.fetch=async(url,options={})=>{
  if(String(url).includes('/ironnest/solve-start')){
    const {kits:sent}=JSON.parse(options.body)
    const id=starts.length;starts.push(sent)
    return json({ok:true,jobId:'test-'+id},202)
  }
  if(String(url).includes('/ironnest/solve-status')){
    const index=Number(new URL(url).searchParams.get('id').slice(5))
    const batch=starts[index],ids=new Set(batch.map(k=>k.kitId))
    if(ids.size===chosen.size&&[...ids].every(k=>chosen.has(k))){
      const placements=batch.flatMap(k=>k.parts.map(p=>({
        kitId:k.kitId,instanceId:p.instanceId,xCm:0,yCm:0,angle:0
      })))
      return json({ok:true,result:{ok:true,placements,layoutValidation:{
        ok:true,minimumMeasuredGapMm:3.8,conflicts:0,outsidePlate:[]
      },geometricOccupancyPct:76}},200)
    }
    return json({ok:false,result:{ok:false,error:'IronNest acomodo 19 piezas, pero faltaron 1.'}},422)
  }
  throw new Error('Unexpected URL: '+url)
}
const out=await lab.solveCompleteKitsWithIronNestLab(kits,{
  optimizationMode:'compact',targetComplete:10,maxGrowth:10,pollMs:1
})
assert.equal(out.selectedKits.length,10,'Should keep a certified ten-figure variant')
assert.equal(out.placements.length,20,'Should receive all 20 pieces')
assert.equal(out.fallbackUsed,false,'Do not settle for nine when a 10-kit variant exists')
assert.ok(starts.some(batch=>batch.length===10&&
  batch.every(k=>chosen.has(k.kitId))),'New replacement combination was not tried')
assert.equal(out.layoutValidation.minimumMeasuredGapMm,3.8)
// Backend may claim layoutValidation.ok=true but return a gap below 2.5mm.
// Compact mode must reject *every* ten-kit candidate and return a valid nine.
const invalidStarts=[]
globalThis.fetch=async(url,options={})=>{
  if(String(url).includes('/ironnest/solve-start')){
    const {kits:sent}=JSON.parse(options.body)
    const id=invalidStarts.length;invalidStarts.push(sent)
    return json({ok:true,jobId:'gap-'+id},202)
  }
  if(String(url).includes('/ironnest/solve-status')){
    const index=Number(new URL(url).searchParams.get('id').slice(4))
    const batch=invalidStarts[index]
    const placements=batch.flatMap(k=>k.parts.map(p=>({kitId:k.kitId,instanceId:p.instanceId,xCm:0,yCm:0,angle:0})))
    return json({ok:true,result:{ok:true,placements,layoutValidation:{
      ok:true,minimumMeasuredGapMm:batch.length===10?1.8:3.2,conflicts:0,outsidePlate:[]
    },geometricOccupancyPct:70}})
  }
  throw new Error('Unexpected URL: '+url)
}
const safeFallback=await lab.solveCompleteKitsWithIronNestLab(kits,{
  optimizationMode:'compact',targetComplete:10,maxGrowth:9,pollMs:1
})
assert.equal(safeFallback.selectedKits.length,9,'Ten-kit geometry below 2.5mm must not be certified')
assert.equal(safeFallback.fallbackUsed,true)
assert.equal(safeFallback.layoutValidation.minimumMeasuredGapMm,3.2)
assert.ok(invalidStarts.some(batch=>batch.length===10))
assert.ok(invalidStarts.some(batch=>batch.length===9))

console.log('OK: compact explores alternative ten-figure kits, never duplicates pieces, and keeps certified ten')
