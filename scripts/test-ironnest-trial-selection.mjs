import assert from 'node:assert/strict'
import {
  selectTrialKits,trialModelSummary,TRIAL_COUNT_OPTIONS,
  canFallbackToTwelve,isPackingFailureResponse,isCertifiedTrialResult
} from '../src/lib/ironnestTrialSelection.js'

const kits=[
 ...Array.from({length:16},(_,i)=>({kitId:'mate-'+i,figure:'Mate Yuyero',priority:i,parts:[{instanceId:'mate-'+i+'-p0'},{instanceId:'mate-'+i+'-p1'}]})),
 ...Array.from({length:4},(_,i)=>({kitId:'heart-'+i,figure:'Corazón',priority:16+i,parts:[{instanceId:'heart-'+i+'-p0'},{instanceId:'heart-'+i+'-p1'}]})),
 ...Array.from({length:3},(_,i)=>({kitId:'cat-'+i,figure:'Gato',priority:20+i,parts:[{instanceId:'cat-'+i+'-p0'},{instanceId:'cat-'+i+'-p1'}]}))
]
const before=JSON.stringify(kits)
const priority=selectTrialKits(kits,12,'priority')
assert.equal(priority.length,12)
assert.equal(trialModelSummary(priority).length,1)
const variety=selectTrialKits(kits,12,'variety')
assert.equal(variety.length,12)
assert.deepEqual(trialModelSummary(variety),[
  {figure:'Mate Yuyero',qty:5},{figure:'Corazón',qty:4},{figure:'Gato',qty:3}
])
assert.equal(new Set(variety.map(x=>x.kitId)).size,12)
assert.equal(variety[0].kitId,'mate-0')
assert.equal(variety[1].kitId,'heart-0')
assert.equal(variety[2].kitId,'cat-0')
assert.equal(selectTrialKits(kits,15,'variety').length,15)
assert.ok(TRIAL_COUNT_OPTIONS.includes(13)&&TRIAL_COUNT_OPTIONS.includes(14)&&TRIAL_COUNT_OPTIONS.includes(15))
assert.equal(JSON.stringify(kits),before,'selection must never change source data')

// 15 different large figures plus one small duplicate of an already chosen
// model: "capacity" can demonstrate >10 without reverting to 12 identical mates.
const model=(name,i,w)=>({
  kitId:'capacity-'+i,figure:name,
  parts:[{instanceId:'capacity-'+i+'-p0',sourceWidthCm:w,sourceHeightCm:w},
         {instanceId:'capacity-'+i+'-p1',sourceWidthCm:w,sourceHeightCm:w}]
})
const diversePool=[
 ...Array.from({length:15},(_,i)=>model('Modelo '+i,i,15+i)),
 model('Modelo 0',16,7)
]
const cap=selectTrialKits(diversePool,15,'capacity')
assert.equal(cap.length,15)
assert.equal(new Set(cap.map(k=>k.kitId)).size,15)
assert.equal(cap.slice(0,10).length,10)
assert.ok(cap.some(k=>k.kitId==='capacity-16'),'Include a small, complete second copy')
assert.ok(Math.max(...trialModelSummary(cap).map(k=>k.qty))<=2,'Avoid excessive repeats')
assert.equal(selectTrialKits(diversePool,15,'variety').length,15)

// The user may have more than 120 mate units queued before any other model.
// Variety must operate on ALL raw pending units, not the first 120 parsed SVGs.
const lots=[
 ...Array.from({length:140},(_,i)=>({figure:'Mate Yuyero',components:[{role:'base'},{role:'tapa'}],unit:i})),
 ...Array.from({length:5},(_,i)=>({figure:'Corazón',components:[{role:'base'},{role:'tapa'}],unit:i}))
]
const sampled=selectTrialKits(lots,15,'variety')
assert.equal(sampled.length,15)
assert.equal(sampled.filter(x=>x.figure==='Corazón').length,5)
assert.equal(sampled.filter(x=>x.figure==='Mate Yuyero').length,10)
assert.equal(lots.length,145,'Selection must not remove or write pending units')

assert.equal(canFallbackToTwelve({requested:15,completed:0,remainingMs:70000,packingFailure:true}),true)
assert.equal(canFallbackToTwelve({requested:12,completed:0,remainingMs:70000,packingFailure:true}),false)
assert.equal(canFallbackToTwelve({requested:15,completed:0,remainingMs:10000,packingFailure:true}),false)
assert.equal(canFallbackToTwelve({requested:15,completed:0,remainingMs:70000,packingFailure:false}),false)
assert.equal(isPackingFailureResponse(422,{result:{error:'IronNest acomodo 28 piezas, pero faltaron 2.'}}),true)
assert.equal(isPackingFailureResponse(200,{result:{error:'IronNest supero 65 segundos'}}),true)
assert.equal(isPackingFailureResponse(200,{result:{error:'IronNest supero 60 segundos'}}),true)
assert.equal(isPackingFailureResponse(422,{result:{error:'SVG no válido'}}),false)
assert.equal(isPackingFailureResponse(503,{error:'Servicio no disponible'}),false)
const two=kits.slice(0,2)
const placements=two.flatMap(k=>k.parts.map(p=>({kitId:k.kitId,instanceId:p.instanceId})))
const result={ok:true,placements,layoutValidation:{ok:true,minimumMeasuredGapMm:4.277,gapViolations:[],outsidePlate:[]}}
assert.equal(isCertifiedTrialResult(result,two).ok,true)
assert.equal(isCertifiedTrialResult({...result,placements:placements.slice(1)},two).ok,false)
assert.equal(isCertifiedTrialResult({...result,layoutValidation:{...result.layoutValidation,minimumMeasuredGapMm:2.99}},two).ok,false)
assert.equal(isCertifiedTrialResult({...result,layoutValidation:{...result.layoutValidation,gapViolations:[{gapMm:1.1}]}},two).ok,false)
assert.equal(isCertifiedTrialResult({...result,placements:[placements[0],placements[0],...placements.slice(2)]},two).ok,false)
console.log('OK: deterministic variety, same original kits, 15 -> 12 safe fallback, strict complete-kit certificate')
