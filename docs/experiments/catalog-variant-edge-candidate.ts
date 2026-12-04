// Candidate for a separate Supabase function. Do not replace catalog-image.
import {createClient} from 'npm:@supabase/supabase-js@2.49.4'
import {createVariantHandler} from './catalog-variant-http-handler.mjs'
const client=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}})
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,HEAD,OPTIONS','Access-Control-Allow-Headers':'if-none-match','X-Content-Type-Options':'nosniff'}
async function rows(name:string,args:Record<string,unknown>={}){
 const {data,error}=await client.rpc(name,args)
 if(error||!Array.isArray(data))throw Error('Variant lookup failed')
 return data
}
const args=(id:string,size:number,version:string)=>({p_id:id,p_size:size,p_version:version})
const handler=createVariantHandler({
 readMeta:async(id:string,size:number,v:string)=>(await rows('catalog_variant_meta_lab',args(id,size,v)))[0]??null,
 readBody:async(id:string,size:number,v:string)=>{
  const row=(await rows('catalog_variant_body_lab',args(id,size,v)))[0]
  if(!row||typeof row.body_base64!=='string'||row.body_base64.length>666672)return null
  return {version:row.version,bytes:Uint8Array.from(atob(row.body_base64),c=>c.charCodeAt(0))}
 }
})
Deno.serve(async req=>{
 const url=new URL(req.url)
 if(url.searchParams.get('manifest')!=='1')return handler(req)
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers})
 if(req.method!=='GET')return new Response(null,{status:405,headers:{...headers,'Cache-Control':'no-store'}})
 try{
  const data=await rows('catalog_variant_manifest_lab')
  if(data.length>400)throw Error('Unexpected manifest size')
  return Response.json(data,{headers:{...headers,'Cache-Control':'public, max-age=60, must-revalidate'}})
 }catch{return Response.json([],{status:503,headers:{...headers,'Cache-Control':'no-store'}})}
})
