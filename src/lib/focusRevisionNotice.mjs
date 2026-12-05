// A focus check is metadata-only, and never replaces a form or a running calculation.
export const MIN_HIDDEN_MS=120000
export const MIN_CHECK_INTERVAL_MS=120000
export function shouldCheckOnReturn({hiddenAt,now,lastCheck,busy}){
 return !busy&&Number.isFinite(hiddenAt)&&now-hiddenAt>=MIN_HIDDEN_MS&&now-lastCheck>=MIN_CHECK_INTERVAL_MS
}
// PostgreSQL text and PostgREST JSON may use different UTC spellings.
// Keep submillisecond precision so a same-millisecond change is not ignored.
function canonicalRevision(value){
 if(typeof value!=='string')return null
 if(value==='')return ''
 const m=value.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(?:Z|\+00(?::?00)?)$/)
 return m?m[1]+'T'+m[2]+'.'+(m[3]||'').padEnd(6,'0')+'Z':value
}
export function changedRevisionKeys(keys,known,remote){
 return keys.filter(k=>!Object.hasOwn(known||{},k)||!Object.hasOwn(remote||{},k)||canonicalRevision(known[k])!==canonicalRevision(remote[k]))
}
