import assert from 'node:assert/strict'
import {readProgressiveTrial} from '../src/lib/ironnestProgressiveTrial.js'
const kits=Array.from({length:3},(_,i)=>({kitId:String(i),figure:'modelo-'+i,priority:i,parts:[0,1].map(j=>({instanceId:i+'-'+j,kitId:String(i),allowRotate:true}))}))
function candidate(n){
  return {selectedKitIds:kits.slice(0,n).map(k=>k.kitId),kitCount:n,pieceCount:n*2,usedWidthMm:900,occupancyPct:40+n,
    layoutValidation:{ok:true,minimumMeasuredGapMm:3.5,outsidePlate:[],gapViolations:[]},
    placements:kits.slice(0,n).flatMap(k=>k.parts.map(p=>({instanceId:p.instanceId,kitId:k.kitId,xCm:10,yCm:10,angle:0,trimXCm:.15,trimYCm:0})))}
}
const good={ok:true,benchmarkOnly:true,progressiveSearch:true,baseline:candidate(2),best:candidate(3),trace:[{accepted:true,from:2,to:3,strategy:'direct',profile:'alternate'}]}
const read=x=>readProgressiveTrial(x,kits,kits.slice(0,2))
assert.equal(read(good).batch.length,3)
assert.equal(read(good).placements[0].trimXCm,.15)
assert.match(read(good).attempts[0],/2 → 3/)
for(const mutate of [
 x=>x.best.placements.pop(),
 x=>x.best.placements[0].trimXCm=undefined,
 x=>x.best.placements[0].angle=NaN,
 x=>x.best.placements[0].kitId='1',
 x=>x.best.selectedKitIds[0]='unknown',
 x=>x.best.occupancyPct=20,
 x=>x.best.layoutValidation.minimumMeasuredGapMm=2.9,
 x=>x.baseline.selectedKitIds=['0','2'],
 x=>x.benchmarkOnly=false,
 x=>x.best.usedWidthMm=Infinity,
]){
 const bad=structuredClone(good);mutate(bad);assert.throws(()=>read(bad))
}
console.log('OK: progressive result validates nested certificate, complete kits, physical metrics and exact SVG offsets')
