import assert from 'node:assert/strict'
import fs from 'node:fs'

const motor=fs.readFileSync(new URL('../src/pages/MotorDefinitivo.jsx',import.meta.url),'utf8')
const lib=fs.readFileSync(new URL('../src/lib/ironnestLab.js',import.meta.url),'utf8')

// The existing production behavior must remain the default.
assert.match(motor,/useState\('fast'\)/)
assert.match(motor,/optimizationMode:nestingMode/)
assert.match(motor,/value=\{nestingMode\}/)
assert.match(motor,/function diagonalRotationCount\(placements\)/)
assert.match(motor,/Rotaciones diagonales:/)
assert.match(motor,/diagonalPieces:diagonalRotationCount\(data\.placements\)/)
assert.match(motor,/candidateLimit=nestingMode==='compact'\?120:60/)
assert.match(motor,/buildIndustrialKits\(designUnits,active\.candidateLimit\|\|60\)/)
assert.match(motor,/candidateLimit:active\.candidateLimit\|\|60/)
assert.match(motor,/<option value="compact">/)
assert.match(motor,/setNestingMode\(e\.target\.value==='compact'\?'compact':'fast'\)/)

// Compact is only an optimization preference; safety constraints remain exact.
assert.match(motor,/const REQUIRED_GAP_MM=2\.5/)
assert.match(motor,/minGap<REQUIRED_GAP_MM/)
assert.match(motor,/conflicts!==0\|\|border!==0/)
assert.match(motor,/registerPlan\(plan\)/)
assert.match(lib,/optimizationMode,\s*kits:/)
assert.match(lib,/optimizationMode:active\.optimizationMode==='compact'\?'compact':'fast'/)
assert.match(lib,/received\.length!==expected\.size/)
assert.match(lib,/targetComplete:9,maxGrowth:9/)

console.log('OK: compact mode opt-in, previous fast default, complete-kit and geometric safety maintained')
