// Catalog-only encoder: preserve aspect ratio and the existing white background.
export function catalogImageDimensions(width,height,max=1600){
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0||!Number.isFinite(max)||max<=0)throw new Error('Invalid image dimensions')
  const scale=Math.min(1,max/Math.max(width,height))
  return {width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))}
}
export function selectCatalogEncoding(jpeg,webp,original=null){
  const valid=(blob,type)=>blob&&blob.type===type&&blob.size>0
  const baseline=valid(jpeg,'image/jpeg')?jpeg:null
  const candidate=valid(webp,'image/webp')?webp:null
  const source=original&&['image/jpeg','image/webp'].includes(original.type)&&original.size>0?original:null
  const reference=source&&(!baseline||source.size<baseline.size)?source:baseline
  if(candidate&&(!reference||candidate.size<=reference.size*.85))return candidate
  return reference||candidate||null
}
export async function optimizeCatalogImage(file,{max=1600,quality=.88,decode=createImageBitmap,makeCanvas=()=>document.createElement('canvas')}={}){
  if(!file||!String(file.type||'').startsWith('image/'))throw new Error('Invalid image file')
  const bitmap=await decode(file)
  try{
    const {width,height}=catalogImageDimensions(bitmap.width,bitmap.height,max)
    const canvas=makeCanvas();canvas.width=width;canvas.height=height
    const ctx=canvas.getContext('2d')
    if(!ctx)throw new Error('Canvas unavailable')
    ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);ctx.drawImage(bitmap,0,0,width,height)
    const encode=async(type,q)=>{try{return await new Promise(resolve=>canvas.toBlob(resolve,type,q))}catch{return null}}
    const [jpeg,webp]=await Promise.all([encode('image/jpeg',.92),encode('image/webp',quality)])
    // Keep original JPEG when already small enough and unscaled. WebP may have transparency.
    const original=file.type==='image/jpeg'&&width===bitmap.width&&height===bitmap.height?file:null
    const blob=selectCatalogEncoding(jpeg,webp,original)
    if(!blob)throw new Error('No valid image encoder available')
    return {blob,width,height,originalBytes:file.size,optimizedBytes:blob.size}
  }finally{bitmap.close?.()}
}
export async function catalogFileToDataUrl(file,options){
  const {blob}=await optimizeCatalogImage(file,options)
  return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onerror=reject;reader.onload=()=>resolve(String(reader.result||''));reader.readAsDataURL(blob)})
}
