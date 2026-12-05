// Only for the local diagnostic build. Block all Supabase mutations.
const readRpcs=new Set(['get_v2_sections','get_v2_section_revisions','get_v2_sections_delta_lab','get_v2_sections_slim_lab','get_v2_catalog_full','get_v2_catalog_image','get_public_catalog_v2','get_public_catalog_image','get_catalog_reviews','get_web_request_preflight_lab'])
export function createReadOnlyFetch(fetchImpl,projectUrl){
 const origin=new URL(projectUrl).origin
 return async (input,init={})=>{
  const url=new URL(typeof input==='string'||input instanceof URL?input:input.url)
  const method=String(init.method||(typeof input==='object'&&input.method)||'GET').toUpperCase()
  const p=url.pathname
  const rpc=p.startsWith('/rest/v1/rpc/')?p.slice('/rest/v1/rpc/'.length):null
  const safeRead=(method==='GET'||method==='HEAD')&&(p.startsWith('/rest/v1/')&&(!rpc||readRpcs.has(rpc))||p==='/auth/v1/user')
  const safePost=method==='POST'&&(rpc&&readRpcs.has(rpc)||p==='/auth/v1/token'&&['password','refresh_token'].includes(url.searchParams.get('grant_type'))||p==='/auth/v1/logout'&&url.searchParams.get('scope')==='local')
  if(url.origin!==origin||!(safeRead||safePost))return new Response(JSON.stringify({message:'Modo local de solo lectura: operación bloqueada',code:'PILOT_READ_ONLY'}),{status:403,headers:{'Content-Type':'application/json'}})
  return fetchImpl(input,init)
 }
}
