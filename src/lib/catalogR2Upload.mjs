// Send original binary bytes only to Cloudflare; Supabase receives metadata only.
export const R2_BASE='https://polifan-fotos.marcelo-molina1982.workers.dev/';
export const MAX_CATALOG_IMAGE_BYTES=8*1024*1024;
const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
export function validateCatalogFile(file){
 if(!file||!Object.hasOwn(ext,file.type)||!Number.isInteger(file.size)||file.size<1||file.size>MAX_CATALOG_IMAGE_BYTES)throw Error('Elegí un JPG, PNG o WebP de hasta 8 MiB.');
}
export async function uploadCatalogFile(file,id,{getSession,apikey,registerBase,fetcher=fetch}){
 validateCatalogFile(file);
 if(!/^[A-Za-z0-9_-]{1,128}$/.test(id))throw Error('Identificador de producto inválido.');
 const {data,error}=await getSession();
 const token=data?.session?.access_token;
 if(error||!token||!apikey)throw Error('Iniciá sesión nuevamente.');
 const bytes=await file.arrayBuffer();
 const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
 const expected=R2_BASE+id+'-'+sha256+'.'+ext[file.type];
 const auth={Authorization:'Bearer '+token,apikey};
 const res=await fetcher(R2_BASE+'upload/'+id,{method:'POST',headers:{...auth,'Content-Type':file.type},body:file,redirect:'error',signal:AbortSignal.timeout(60000)});
 const check=async response=>{let out;try{out=await response.json()}catch{throw Error('El servidor no devolvió una respuesta válida.')}if(!response.ok)throw Error(out?.error||'No se pudo subir la foto.');if(out.url!==expected||out.sha256!==sha256||out.bytes!==file.size||out.type!==file.type)throw Error('No coincide la integridad de la imagen.');return out};
 await check(res);
 const verified=await fetcher(registerBase.replace(/\/$/,'')+'/functions/v1/register-r2-catalog-image',{method:'POST',headers:{...auth,'Content-Type':'application/json'},body:JSON.stringify({productId:id,sha256,bytes:file.size,type:file.type}),redirect:'error',signal:AbortSignal.timeout(35000)});
 await check(verified);
 return expected;
}
