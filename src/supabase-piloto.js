import {createClient} from '@supabase/supabase-js'
import {measurePilot} from './lib/supabasePilotMeasure.mjs'
const el=id=>document.getElementById(id)
const status=text=>{el('status').textContent=text}
const expected='https://eftksimpkkvmyfurwqii.supabase.co'
const url=String(import.meta.env.VITE_SUPABASE_URL||'').replace(/\/$/,'')
const key=String(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY||'')
if(url!==expected||!key||(!key.startsWith('sb_publishable_')&&!key.startsWith('eyJ'))){
 el('enter').disabled=true
 status('Configuración de prueba no disponible. No ingreses credenciales.')
}else{
 // Reject legacy JWT keys that are not the public anon role.
 let publicKey=key.startsWith('sb_publishable_')
 if(!publicKey)try{publicKey=JSON.parse(atob(key.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).role==='anon'}catch{}
 if(!publicKey){el('enter').disabled=true;status('Clave pública inválida.');throw Error('Expected publishable key')}
 const client=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}})
 let busy=false,logged=false
 el('login').addEventListener('submit',async e=>{
  e.preventDefault();if(busy)return
  busy=true;el('enter').disabled=true;status('Verificando cuenta…')
  const email=el('email').value,password=el('password').value
  el('password').value=''
  try{
   const {data,error}=await client.auth.signInWithPassword({email,password})
   if(error||!data.session)throw Error()
   logged=true;el('login').hidden=true;el('pilot').hidden=false;el('email').value='';status('Sesión de prueba iniciada.')
  }catch{status('No se pudo iniciar sesión. Verificá tus credenciales.')}
  finally{busy=false;el('enter').disabled=false}
 })
 el('measure').addEventListener('click',async()=>{
  if(busy||!logged)return
  busy=true;el('measure').disabled=true;el('logout').disabled=true;el('results').textContent='';status('Consultando…')
  try{
   const r=await measurePilot((n,a)=>client.rpc(n,a))
   const fmt=n=>n.toLocaleString('es-AR')
   el('results').textContent=['Primera lectura: '+fmt(r.firstBytes)+' bytes · '+fmt(r.firstMs)+' ms','Segunda lectura: '+fmt(r.repeatBytes)+' bytes · '+fmt(r.repeatMs)+' ms','Secciones modificadas entre consultas: '+r.changedSections,'Preparación solicitudes: '+fmt(r.preflightBytes)+' bytes · '+fmt(r.preflightMs)+' ms','Pedidos: '+r.orders+' | Productos: '+r.products].join('\n')
   status('Medición terminada. No se registraron cambios.')
  }catch{status('La prueba no pudo completarse. No se realizó ningún guardado.')}
  finally{busy=false;el('measure').disabled=false;el('logout').disabled=false}
 })
 el('logout').addEventListener('click',async()=>{
  if(busy)return
  // Do not revoke the user's other sessions.
  logged=false;el('pilot').hidden=true;el('results').textContent='';el('login').hidden=false
  try{await client.auth.signOut({scope:'local'})}catch{}
  status('Sesión de prueba cerrada.')
 })
}
