import assert from 'node:assert/strict'
import {
  PROGRESSIVE_START_KITS,PROGRESSIVE_RESERVE_MS,
  trialKitEnvelopeAreaCm2,orderedGrowthCandidates,deferredTrialKits,
  shouldTryProgressiveGrowth,isBetterCertifiedTrial
} from '../src/lib/ironnestTrialProgression.js'

const mk=(id,figure,w,h)=>({kitId:id,figure,parts:[
 {instanceId:id+'-base',sourceWidthCm:w,sourceHeightCm:h,role:'base'},
 {instanceId:id+'-tapa',sourceWidthCm:w,sourceHeightCm:h,role:'tapa'}
]})
const all=[
 ...Array.from({length:10},(_,i)=>mk('base'+i,'Modelo '+i,12,12)),
 mk('elephant','Elefante',26,17),mk('name','Te Amo',15,8),
 mk('cat','Gato',11,10),mk('mariposa','Mariposa',19,16),
 mk('unicorn','Unicornio',18,12)
]
const before=JSON.stringify(all)
assert.equal(PROGRESSIVE_START_KITS,10)
assert.ok(PROGRESSIVE_RESERVE_MS>=10000)
assert.equal(trialKitEnvelopeAreaCm2(all[10]),884)
assert.deepEqual(orderedGrowthCandidates(all,all.slice(0,10),'priority').map(k=>k.kitId),
 ['elephant','name','cat','mariposa','unicorn'])
assert.deepEqual(orderedGrowthCandidates(all,all.slice(0,10),'variety').map(k=>k.kitId),
 ['cat','name','unicorn','mariposa','elephant'])
assert.deepEqual(deferredTrialKits(all,all.slice(0,10)).map(k=>k.kitId),
 ['elephant','name','cat','mariposa','unicorn'])
assert.deepEqual(deferredTrialKits(all,[...all.slice(0,10),all[12]]).map(k=>k.kitId),
 ['elephant','name','mariposa','unicorn'],'Noncontiguous kit choice not counted as packed')
assert.ok(shouldTryProgressiveGrowth({have:10,requested:15,elapsedMs:25000,budgetMs:270000}))
assert.equal(shouldTryProgressiveGrowth({have:15,requested:15,elapsedMs:25000,budgetMs:270000}),false)
assert.equal(shouldTryProgressiveGrowth({have:10,requested:15,elapsedMs:260000,budgetMs:270000}),false)
assert.equal(shouldTryProgressiveGrowth({have:9,requested:15,elapsedMs:10000,budgetMs:270000}),false)
const valid10={certificateOk:true,count:10,selectedKits:all.slice(0,10)}
let best=null
if(isBetterCertifiedTrial(valid10,best))best=valid10
assert.equal(best.count,10)
const invalid11={certificateOk:false,count:11}
assert.equal(isBetterCertifiedTrial(invalid11,best),false)
assert.equal(isBetterCertifiedTrial({certificateOk:true,count:9},best),false)
assert.equal(isBetterCertifiedTrial({certificateOk:true,count:10},best),false)
assert.equal(best.count,10,'A failed 11 search does not erase certified 10')
const valid11={certificateOk:true,count:11,selectedKits:[...all.slice(0,10),all[12]]}
assert.equal(isBetterCertifiedTrial(valid11,best),true)
best=valid11
assert.equal(best.count,11)
assert.deepEqual(deferredTrialKits(all,best.selectedKits).length,4)
assert.equal(JSON.stringify(all),before,'Never mutate the queue of pending orders')
console.log('OK: 10 certified baseline preserved after 11 timeout, exact deferred kits, no false success, no mutation')
