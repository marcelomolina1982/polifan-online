import fs from 'node:fs'
import path from 'node:path'
// Print only paths and line numbers; avoid customer data, source blobs and secrets.
function walk(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)])}
const hits=[]
for(const file of walk('src')){
 if(!/\.(?:js|jsx|ts|tsx|mjs)$/.test(file)||file.endsWith('catalogImages.js'))continue
 const source=fs.readFileSync(file,'utf8')
 const patterns=[['direct app_state',/\.from\(\s*['"]app_state['"]\s*\)/g],['raw app_state URL',/\/rest\/v1\/app_state\b/g],['visibility listener',/addEventListener\(\s*['"]visibilitychange['"]/g],['focus listener',/addEventListener\(\s*['"]focus['"]/g]]
 for(const [type,regex] of patterns)for(const m of source.matchAll(regex))hits.push({file,line:source.slice(0,m.index).split('\n').length,type})
}
for(const h of hits)console.log('AUDIT',JSON.stringify(h))
console.log('AUDIT total',hits.length)
// Prevent the discovered unconditional review load from returning.
if(hits.some(h=>h.file==='src/trustCatalogEnhancements.js'&&h.type==='direct app_state'))throw Error('Legacy review component must never query full state')
