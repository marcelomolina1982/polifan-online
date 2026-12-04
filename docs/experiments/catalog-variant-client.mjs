// Review only: public catalog stays compatible when the optional manifest is unavailable.
// Never replace persisted product.image or image data used by PDF/printing.
const versionPattern=/^h-[a-f0-9]{64}-[a-f0-9]{64}$/
const endpoint='https://eftksimpkkvmyfurwqii.supabase.co/functions/v1/catalog-variant-lab'
export function variantIndex(rows){
 const out=new Map()
 if(!Array.isArray(rows)||rows.length>400)return out
 for(const r of rows){
  if(typeof r?.product_id!=='string'||!r.product_id||r.product_id.length>160||![480,800].includes(r.max_side)||!versionPattern.test(r.version||''))continue
  out.set(JSON.stringify([r.product_id,r.max_side]),r.version)
 }
 return out
}
export function displayPhoto(product,index,size){
 const original=typeof product?.image==='string'?product.image:''
 const id=product?.id
 const version=index?.get(JSON.stringify([id,size]))
 if(!version||![480,800].includes(size))return {src:original,fallback:original,optimized:false}
 const params=new URLSearchParams({id,size:String(size),v:version})
 return {src:endpoint+'?'+params,fallback:original,optimized:true}
}
// Network is injected for testing. Errors and invalid responses preserve original catalog behavior.
export async function fetchVariantIndex(fetchImpl=fetch){
 try{
  const res=await fetchImpl(endpoint+'?manifest=1',{signal:AbortSignal.timeout(5000)})
  if(!res.ok)return new Map()
  return variantIndex(await res.json())
 }catch{return new Map()}
}
