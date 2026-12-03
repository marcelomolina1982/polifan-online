import assert from 'node:assert/strict'
import fs from 'node:fs'

const app=fs.readFileSync(new URL('../src/ironnest-prueba.jsx',import.meta.url),'utf8')
const config=fs.readFileSync(new URL('../vite.config.js',import.meta.url),'utf8')
const html=fs.readFileSync(new URL('../ironnest-prueba.html',import.meta.url),'utf8')
const trial=fs.readFileSync(new URL('../src/lib/ironnestTrialSelection.js',import.meta.url),'utf8')
assert.match(trial,/TRIAL_MIN_GAP_MM=3/)
assert.match(trial,/gap<TRIAL_MIN_GAP_MM/)
assert.match(trial,/isCertifiedTrialResult/)
assert.match(trial,/source\.slice\(0,limit\)/)
const progression=fs.readFileSync(new URL('../src/lib/ironnestTrialProgression.js',import.meta.url),'utf8')
assert.match(progression,/PROGRESSIVE_START_KITS=10/)
assert.match(progression,/deferredTrialKits/)
assert.match(progression,/isBetterCertifiedTrial/)
const motor=fs.readFileSync(new URL('../src/pages/MotorDefinitivo.jsx',import.meta.url),'utf8')

for(const item of [
  'loadV2Sections(NEEDED)',
  "const NEEDED=['orders','movements','stockMin','figures','cutBatches','svgLibrary']",
  "const STAGING_HOST='polifan-motor-1230-bench-v2.onrender.com'",
  'function safeEngine(text)',
  'url.hostname!==STAGING_HOST',
  "function certify(result,kits)",
  'isCertifiedTrialResult(result,kits)',
  'buildIronNestPayload(kits,{optimizationMode:mode})',
  "composeIndustrialSvg(r.placements,partMap)",
  "'CERTIFICADO EN ENSAYO':'MEJOR PLACA CERTIFICADA EN ENSAYO'", 
  'selectTrialKits(candidate.all,count,selectionMode)',
  'TRIAL_COUNT_OPTIONS.map(',
  'shouldTryProgressiveGrowth(',
  'orderedGrowthCandidates(',
  'updateBest(await tryBatch(initial',
  'selectedKits:batch',
  'Conservamos ', 
  'Pediste {result.requested}, se certificaron solamente {result.count}',
  'NO MODIFICA SUPABASE',
  'No existen botones de registro'
]){
  assert.ok(app.includes(item),'Expected safe bench item missing: '+item)
}
assert.doesNotMatch(app,/onSave|patchV2Sections|insert\s*\(|upsert\s*\(|update\s*\(|delete\s*\(|registerPlan\s*\(/)
assert.doesNotMatch(app,/https:\/\/polifan-ironnest-hardbound-lab\.onrender\.com/)
assert.match(motor,/export \{libraryIndex, pendingUnits, buildIndustrialKits, composeIndustrialSvg\}/)
assert.match(config,/VERCEL_ENV==='preview'/)
assert.match(config,/VERCEL_GIT_COMMIT_REF==='experiment\/ironnest-integrated-20261201'/)
assert.match(config,/ironnest-prueba\.html/)
assert.match(html,/<meta name="robots" content="noindex,nofollow,noarchive"/)
assert.match(html,/src\/ironnest-prueba\.jsx/)
console.log('OK: dedicated read-only bench only reads authenticated sections, requires a non-production engine, and cannot register cuts')
