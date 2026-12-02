import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'

const vercel=JSON.parse(readFileSync(new URL('../vercel.json',import.meta.url),'utf8'))
assert.equal(vercel.ignoreCommand,'node scripts/vercel-branch-allowlist.cjs')
assert.ok(vercel.ignoreCommand.length<=256)
const cases=[
 ['prj_ZDDrywKjX6lBXYL8LsYDNrhJhT01','app-v2-parallel',1],
 ['prj_BVH6xcl7iSdhFvUXp2XJJBvTLmJu','main',1],
 ['prj_BVH6xcl7iSdhFvUXp2XJJBvTLmJu','recovery-sparrow-ui-20260908',1],
 ['prj_IiFeZBpKJ6nBZHYTwkT2XRlC1aq4','experiment/ironnest-integrated-20261201',1],
 ['prj_IiFeZBpKJ6nBZHYTwkT2XRlC1aq4','main',0],
 ['prj_BVH6xcl7iSdhFvUXp2XJJBvTLmJu','experiment/ironnest-integrated-20261201',0],
 ['prj_ZDDrywKjX6lBXYL8LsYDNrhJhT01','main',0],
 ['prj_IiFeZBpKJ6nBZHYTwkT2XRlC1aq4','feature/unsafe',0],
 ['unknown','experiment/ironnest-integrated-20261201',0],
 ['', '',0]
]
for(const [project,branch,expected] of cases){
 const result=spawnSync(process.execPath,['scripts/vercel-branch-allowlist.cjs'],{
  env:{...process.env,VERCEL_PROJECT_ID:project,VERCEL_GIT_COMMIT_REF:branch},
  encoding:'utf8'
 })
 assert.equal(result.status,expected,JSON.stringify({project,branch,stdout:result.stdout,stderr:result.stderr}))
}
console.log('OK: staging-only branch control, original production pairs unchanged, all 10 cases passed')
