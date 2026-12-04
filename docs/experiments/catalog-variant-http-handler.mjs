// Review only. Separate endpoint for generated derivatives; never writes to the database.
// readMeta and readBody must enforce current source hash + public membership in the DB.
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,HEAD,OPTIONS','Access-Control-Allow-Headers':'if-none-match','Access-Control-Expose-Headers':'ETag,Content-Length,Content-Type','Cross-Origin-Resource-Policy':'cross-origin','X-Content-Type-Options':'nosniff'}
const validVersion=v=>typeof v==='string'&&/^h-[a-f0-9]{64}-[a-f0-9]{64}$/.test(v)
const fail=(status,message='')=>new Response(message||null,{status,headers:{...cors,'Cache-Control':'no-store'}})
const etag=v=>'"'+v+'"'
// Finite freshness: hiding a product cannot revoke a browser's already cached bytes.
// Keep it short rather than declaring public derivatives immutable for a full year.
const headers=(v,bytes)=>({...cors,'Cache-Control':'public, max-age=3600, must-revalidate','ETag':etag(v),'Content-Type':'image/webp','Content-Length':String(bytes)})
function matches(header,v){return header.split(',').some(s=>s.trim().replace(/^W\//,'')===etag(v)||s.trim()==='*')}
export function createVariantHandler({readMeta,readBody}){
 return async req=>{
  const method=req.method
  if(method==='OPTIONS')return new Response(null,{status:204,headers:cors})
  if(method!=='GET'&&method!=='HEAD')return fail(405)
  const params=new URL(req.url).searchParams,id=params.get('id')||'',size=params.get('size'),v=params.get('v')
  if(!id||id.length>160||!['480','800'].includes(size)||!validVersion(v))return fail(400)
  const conditional=req.headers.get('if-none-match')||''
  try{
   if(method==='HEAD'||conditional){
    const meta=await readMeta(id,Number(size),v)
    if(!meta||meta.version!==v||!Number.isInteger(meta.bytes)||meta.bytes<16||meta.bytes>500000)return fail(404)
    const h=headers(v,meta.bytes)
    if(conditional&&matches(conditional,v)){delete h['Content-Length'];return new Response(null,{status:304,headers:h})}
    if(method==='HEAD')return new Response(null,{status:200,headers:h})
   }
   // Body query independently checks version and visibility. If replaced between
   // metadata and body requests, do not send new bytes at the old URL.
   const row=await readBody(id,Number(size),v)
   if(!row||row.version!==v||!(row.bytes instanceof Uint8Array)||row.bytes.length<16||row.bytes.length>500000)return fail(404)
   const b=row.bytes
   if(String.fromCharCode(...b.slice(0,4))!=='RIFF'||String.fromCharCode(...b.slice(8,12))!=='WEBP')return fail(404)
   return new Response(b,{status:200,headers:headers(v,b.length)})
  }catch{return fail(503)}
 }
}
