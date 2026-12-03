// EXPERIMENT ONLY. Web-standard handler with injectable DB adapter.
// Not deployed to Supabase. Adapter reads image and hash from the same row.
const cors={
 'Access-Control-Allow-Origin':'*',
 'Access-Control-Allow-Methods':'GET,HEAD,OPTIONS',
 'Access-Control-Allow-Headers':'content-type,authorization,apikey,x-client-info,if-none-match',
 'Access-Control-Expose-Headers':'ETag,Content-Length,Content-Type',
 'Cross-Origin-Resource-Policy':'cross-origin',
 'X-Content-Type-Options':'nosniff'
}
const noStore={'Cache-Control':'no-store'}
const validHash=h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h)
function policy(id,version,hash){
 const canonical=validHash(hash)?'h-'+hash:null
 const current=canonical!==null&&version===canonical
 const etag=canonical?'"'+encodeURIComponent(id)+'-'+canonical+'"':null
 return {current,etag,headers:{...cors,'Cache-Control':current?'public, max-age=31536000, immutable':'no-store',...(etag?{'ETag':etag}:{})}}
}
export function createImageHandler({readMeta,readImage}){
 return async function handle(req){
  const error=(status,message)=>new Response(req.method==='HEAD'?null:message,{status,headers:{...cors,...noStore}})
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors})
  if(!['GET','HEAD'].includes(req.method))return error(405,'Method not allowed')
  const url=new URL(req.url),id=(url.searchParams.get('id')||'').trim(),version=url.searchParams.get('v')||''
  if(!id||id.length>160||/[\x00-\x1f\x7f]/.test(id))return error(400,'Bad request')
  const conditional=req.headers.get('if-none-match')
  try{
   // HEAD and exact conditional requests can avoid loading the image bytes.
   if(req.method==='HEAD'||conditional){
    const meta=await readMeta(id)
    if(!meta)return error(404,'Not found')
    const p=policy(id,version,meta.content_hash)
    if(p.current&&conditional===p.etag)return new Response(null,{status:304,headers:p.headers})
    if(req.method==='HEAD')return new Response(null,{status:200,headers:p.headers})
   }
   // Ordinary GET needs only one query. Never cache based on a prior metadata read.
   const row=await readImage(id)
   if(!row)return error(404,'Not found')
   const match=String(row.image||'').match(/^data:(image\/(?:jpeg|png|webp|gif|avif));base64,([A-Za-z0-9+/=]+)$/i)
   if(!match)return error(404,'Not found')
   let bytes
   try{bytes=Uint8Array.from(atob(match[2]),c=>c.charCodeAt(0))}catch{return error(404,'Not found')}
   if(!bytes.length)return error(404,'Not found')
   const p=policy(id,version,row.content_hash)
   if(p.current&&conditional===p.etag)return new Response(null,{status:304,headers:p.headers})
   return new Response(bytes,{status:200,headers:{...p.headers,'Content-Type':match[1].toLowerCase(),'Content-Length':String(bytes.length)}})
  }catch{return error(503,'Temporary error')}
 }
}
