// EXPERIMENT ONLY. No network calls or production deployment.
// Hash must be the SHA-256 of the stored data URL in the SAME DB snapshot as the response bytes.
export function imageCachePolicy({id,requestedVersion,actualHash,ifNoneMatch='',method='GET',imageExists=true}){
  const noStore={'Cache-Control':'no-store'}
  if(!imageExists)return {status:404,headers:noStore,sendBody:false}
  if(!['GET','HEAD'].includes(method))return {status:405,headers:noStore,sendBody:false}
  if(!/^[a-f0-9]{64}$/.test(actualHash||''))return {status:200,headers:noStore,sendBody:method==='GET'}
  const canonicalVersion='h-'+actualHash
  const etag='"'+encodeURIComponent(id)+'-'+canonicalVersion+'"'
  const matches=requestedVersion===canonicalVersion
  // The current image may be served for old URLs, but must never be cached
  // under an obsolete content version. Only match the hash of the same row
  // snapshot as the bytes that will actually be returned.
  const headers={'Cache-Control':matches?'public, max-age=31536000, immutable':'no-store','ETag':etag}
  if(matches&&ifNoneMatch===etag)return {status:304,headers,sendBody:false}
  return {status:200,headers,sendBody:method==='GET'}
}

export function runTests(){
 const a='a'.repeat(64),b='b'.repeat(64),id='demo 1',old='h-'+a,current='h-'+b
 const req={id,actualHash:a,requestedVersion:old}
 const checks=[
 ['correct version is immutable',()=>imageCachePolicy(req).headers['Cache-Control'].includes('immutable')],
 ['price-only change keeps ETag',()=>imageCachePolicy({...req,productUpdatedAt:'later'}).headers.ETag===imageCachePolicy(req).headers.ETag],
 ['same-second replacement has new ETag',()=>imageCachePolicy({...req,actualHash:b,requestedVersion:current}).headers.ETag!==imageCachePolicy(req).headers.ETag],
 ['old URL serves current image without cache',()=>{const r=imageCachePolicy({...req,actualHash:b});return r.status===200&&r.sendBody&&r.headers['Cache-Control']==='no-store'}],
 ['legacy timestamp URL remains usable',()=>{const r=imageCachePolicy({...req,requestedVersion:'1796330000'});return r.status===200&&r.headers['Cache-Control']==='no-store'}],
 ['exact ETag returns 304',()=>{const r=imageCachePolicy({...req,ifNoneMatch:imageCachePolicy(req).headers.ETag});return r.status===304&&!r.sendBody}],
 ['stale version cannot produce 304',()=>imageCachePolicy({...req,actualHash:b,ifNoneMatch:imageCachePolicy({...req,actualHash:b}).headers.ETag}).status===200],
 ['HEAD omits body',()=>!imageCachePolicy({...req,method:'HEAD'}).sendBody],
 ['missing image not cached',()=>{const r=imageCachePolicy({...req,imageExists:false});return r.status===404&&r.headers['Cache-Control']==='no-store'}],
 ['invalid digest fails safe',()=>imageCachePolicy({...req,actualHash:'bad'}).headers['Cache-Control']==='no-store'],
 ['unversioned image remains usable',()=>{const r=imageCachePolicy({...req,requestedVersion:''});return r.status===200&&r.headers['Cache-Control']==='no-store'}],
 ['race between metadata and body is rechecked',()=>{const meta=imageCachePolicy(req);const body=imageCachePolicy({...req,actualHash:b});return meta.headers['Cache-Control'].includes('immutable')&&body.headers['Cache-Control']==='no-store'}]
 ]
 for(const [name,check] of checks){if(!check())throw Error(name)}
 return checks.map(([name])=>({name,passed:true}))
}

console.log(JSON.stringify(runTests(),null,2))
