import assert from 'node:assert/strict'
import {createReadOnlyFetch} from '../src/lib/localTrafficReadOnly.mjs'
const origin='https://example.supabase.co'
let passed=0
const safe=createReadOnlyFetch(async()=>{passed++;return new Response('{}')},origin)
for(const [path,method] of [['/auth/v1/token?grant_type=password','POST'],['/auth/v1/token?grant_type=refresh_token','POST'],['/auth/v1/logout?scope=local','POST'],['/rest/v1/rpc/get_v2_sections_delta_lab','POST'],['/rest/v1/rpc/get_v2_sections','POST'],['/rest/v1/app_state','GET']])assert.equal((await safe(origin+path,{method})).status,200)
for(const [path,method] of [['/rest/v1/rpc/patch_v2_sections_cas','POST'],['/rest/v1/rpc/confirm_web_request_atomic','POST'],['/rest/v1/app_state','PATCH'],['/rest/v1/app_state','DELETE'],['/rest/v1/catalog_product_images','POST'],['/auth/v1/logout?scope=global','POST'],['/auth/v1/signup','POST']])assert.equal((await safe(origin+path,{method})).status,403)
assert.equal((await safe('https://elsewhere.example/rest/v1/app_state')).status,403)
assert.equal(passed,6)
assert.equal((await safe(origin+'/rest/v1/rpc/get_v2_sections_slim_lab',{method:'POST'})).status,200)
assert.equal((await safe(origin+'/rest/v1/rpc/append_finished_cut_lab',{method:'POST'})).status,403)
console.log('PASS: local preview blocks mutations and global logout')
