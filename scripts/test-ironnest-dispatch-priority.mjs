import assert from 'node:assert/strict'
import fs from 'node:fs'
const source=fs.readFileSync(new URL('../src/lib/ironnestLab.js',import.meta.url),'utf8').replaceAll('import.meta.env.VITE_IRONNEST_LAB_URL','undefined')
const lab=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}})
function kit(i,date,width){return {kitId:'kit'+i,figure:'Test'+i,date,priority:i,parts:[0,1].map(j=>({kitId:'kit'+i,instanceId:'kit'+i+'-p'+j,svgText:'<svg/>',sourceWidthCm:width,sourceHeightCm:10}))}}
const day1='2026-12-04',day2='2026-12-05',day3='2026-12-07'
let batches=[],failWhen=()=>false
globalThis.fetch=async(url,opts={})=>{
 if(String(url).includes('/ironnest/solve-start')&&opts.method==='POST'){
  batches.push(JSON.parse(opts.body).kits)
  return json({ok:true,jobId:'job-'+(batches.length-1)},202)
 }
 if(String(url).includes('/ironnest/solve-status')){
  const id=new URL(url).searchParams.get('id'),b=batches[Number(id.slice(4))]
  if(failWhen(b))return json({ok:false,result:{ok:false,error:'IronNest acomodo 19 piezas, pero faltaron 1. No se registro ninguna placa.'}},422)
  return json({ok:true,result:{ok:true,placements:b.flatMap(k=>k.parts.map(p=>({kitId:k.kitId,instanceId:p.instanceId,xCm:0,yCm:0,angle:0}))),layoutValidation:{ok:true,minimumMeasuredGapMm:3.5,conflicts:0,outsidePlate:[]}}})
 }
 throw Error('unexpected test fetch')
}
const solve=(kits,targetComplete,maxGrowth)=>lab.solveCompleteKitsWithIronNestLab(kits,{targetComplete,maxGrowth,pollMs:1})
const reset=fn=>{batches=[];failWhen=fn||(()=>false)}
const assertPrefix=(all,attempts)=>{
 for(const batch of attempts){
  const ids=new Set(batch.map(k=>k.kitId))
  const pending=all.filter(k=>!ids.has(k.kitId))
  const date=k=>k.date||'9999-12-31'
  assert.ok(!pending.length||batch.every(k=>date(k)<=pending.map(date).sort()[0]),'A later date displaced an earlier pending kit')
 }
}
let all=[...Array.from({length:12},(_,i)=>kit(i,day1,25+i)),...Array.from({length:8},(_,i)=>kit(i+12,day3,2))]
reset(b=>b.length===10&&b.some(k=>k.kitId==='kit0'))
let result=await solve(all,10,10)
assertPrefix(all,batches);assert.equal(result.selectedKits.length,9);assert.ok(result.selectedKits.every(k=>k.date===day1));console.log('PASS 1: base retries and fallback never substitute later compact kits')
all=[...Array.from({length:10},(_,i)=>kit(i,day1,12)),...Array.from({length:5},(_,i)=>kit(i+10,day2,30)),kit(15,day3,1)]
reset(b=>b.length>10)
result=await solve(all,10,16)
assertPrefix(all,batches);assert.equal(result.selectedKits.length,10);assert.equal(result.nextDispatchDate,day2);assert.ok(!batches.some(b=>b.some(k=>k.date===day3)));console.log('PASS 2: when next dispatch day does not fit, growth stops instead of skipping two days')
all=[kit(0,day1,12),kit(1,day1,12),kit(2,day2,30),kit(3,day2,20),kit(4,day3,1)]
reset(b=>b.length===3&&b.some(k=>k.kitId==='kit2'))
result=await solve(all,3,3)
assertPrefix(all,batches);assert.deepEqual(result.selectedKits.map(k=>k.kitId),['kit0','kit1','kit3']);console.log('PASS 3: geometry may choose a better-fitting kit on the same date')
all=[kit(0,day3,1),kit(1,day1,20),kit(2,day2,10),kit(3,'',1)]
reset();result=await solve(all,2,4)
assertPrefix(all,batches);assert.deepEqual(result.selectedKits.map(k=>k.kitId),['kit1','kit2','kit0','kit3']);console.log('PASS 4: dates outrank input rank and undated jobs come last')
all=[...Array.from({length:10},(_,i)=>kit(i,day1,10)),kit(10,day2,12),kit(11,day3,1)]
reset();result=await solve(all,10,12)
assertPrefix(all,batches);assert.equal(result.selectedKits.length,12);assert.equal(result.nextDispatchDate,null);console.log('PASS 5: following dates are eligible after the previous date is covered')

all=[...Array.from({length:10},(_,i)=>({...kit(i,day1,8),figure:'Mate'})),{...kit(10,day1,24),figure:'Copa'},{...kit(11,day1,25),figure:'Dinosaurio'},{...kit(12,day2,1),figure:'Estrella'}]
reset();result=await solve(all,10,10)
assertPrefix(all,batches);assert.equal(result.selectedKits.length,10);assert.deepEqual(new Set(result.selectedKits.map(k=>k.figure)),new Set(['Mate','Copa','Dinosaurio']));console.log('PASS 6: initial selection includes different shapes from the same dispatch day')
all=[...Array.from({length:10},(_,i)=>({...kit(i,day1,8),figure:'Mate'})),{...kit(10,day2,10),figure:'Mate'},{...kit(11,day2,24),figure:'Copa'}, {...kit(12,day3,1),figure:'Estrella'}]
reset();result=await solve(all,10,11)
assertPrefix(all,batches);assert.equal(result.selectedKits.at(-1).figure,'Copa');console.log('PASS 7: growth tries underrepresented same-day figures before another mate')
all=Array.from({length:12},(_,i)=>({...kit(i,day1,8),figure:'Mate'}))
reset();result=await solve(all,10,12)
assert.equal(result.selectedKits.length,12);console.log('PASS 8: no artificial repeat cap when real orders require many identical figures')
