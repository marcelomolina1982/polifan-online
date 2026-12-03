import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {createHash} from 'node:crypto'
import {createImageHandler} from './supabase-image-http-handler.mjs'
const digest=image=>createHash('sha256').update(image,'utf8').digest('hex')
const row=raw=>({image:raw,content_hash:digest(raw)})
const a=row('data:image/jpeg;base64,YQ=='),b=row('data:image/webp;base64,Yg==')
let current=a,metaCalls=0,bodyCalls=0,fail=false,afterMeta=null
const handler=createImageHandler({
 readMeta:async id=>{metaCalls++;if(fail)throw Error('synthetic failure');const result=id==='demo'&&current?{content_hash:current.content_hash}:null;if(afterMeta){afterMeta();afterMeta=null}return result},
 readImage:async id=>{bodyCalls++;if(fail)throw Error('synthetic failure');return id==='demo'&&current?{...current}:null}
})
const server=createServer(async(req,res)=>{
 try{
  const result=await handler(new Request('http://localhost'+req.url,{method:req.method,headers:req.headers}))
  res.writeHead(result.status,Object.fromEntries(result.headers))
  res.end(Buffer.from(await result.arrayBuffer()))
 }catch(e){res.writeHead(500);res.end(String(e))}
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const url='http://127.0.0.1:'+server.address().port+'/catalog-image'
const request=(v,opts={})=>fetch(url+'?id=demo&v='+encodeURIComponent(v),opts)
const va='h-'+a.content_hash,vb='h-'+b.content_hash
const immutable=r=>assert.match(r.headers.get('cache-control'),/immutable/)
const noStore=r=>assert.equal(r.headers.get('cache-control'),'no-store')
const checks=[]
const pass=name=>{checks.push(name);console.log('PASS: '+name)}
try{
 let r=await request(va)
 assert.equal(r.status,200);immutable(r);assert.equal(await r.text(),'a');assert.equal(r.headers.get('content-type'),'image/jpeg');assert.equal(r.headers.get('content-length'),'1')
 assert.equal(metaCalls,0);assert.equal(bodyCalls,1)
 const etag=r.headers.get('etag');pass('normal GET uses one DB read and correct bytes')
 r=await request(va,{headers:{'If-None-Match':etag}})
 assert.equal(r.status,304);assert.equal(await r.text(),'');assert.equal(bodyCalls,1);assert.equal(metaCalls,1);pass('304 reads metadata only')
 r=await request(va,{method:'HEAD'});assert.equal(r.status,200);assert.equal(await r.text(),'');assert.equal(bodyCalls,1);pass('HEAD never reads image body')
 r=await request('1796330000');assert.equal(r.status,200);noStore(r);assert.equal(await r.text(),'a');pass('legacy timestamp URL remains usable')
 r=await request('');assert.equal(r.status,200);noStore(r);pass('unversioned URL remains usable')
 current=b;r=await request(vb);immutable(r);assert.equal(await r.text(),'b');assert.notEqual(r.headers.get('etag'),etag);pass('replacement changes version and MIME')
 r=await request(va,{headers:{'If-None-Match':etag}});assert.equal(r.status,200);noStore(r);assert.equal(await r.text(),'b');pass('old ETag never validates new image')
 current=a;afterMeta=()=>{current=b};r=await request(va,{headers:{'If-None-Match':'"wrong"'}})
 assert.equal(r.status,200);noStore(r);assert.equal(await r.text(),'b');pass('concurrent replacement between reads cannot cache new bytes under old URL')
 current=null;r=await request(vb);assert.equal(r.status,404);noStore(r);pass('missing row does not cache error')
 current={image:'data:text/html;base64,YQ==',content_hash:a.content_hash};r=await request(va);assert.equal(r.status,404);noStore(r);pass('invalid MIME rejected')
 current={image:'data:image/jpeg;base64,===',content_hash:a.content_hash};r=await request(va);assert.equal(r.status,404);noStore(r);pass('malformed base64 rejected')
 current={...a,content_hash:null};r=await request(va);assert.equal(r.status,200);noStore(r);pass('missing hash never enables immutable caching')
 current=a;fail=true;r=await request(va);assert.equal(r.status,503);noStore(r);fail=false;pass('DB failure fails closed')
 r=await fetch(url+'?id=');assert.equal(r.status,400);noStore(r);pass('invalid identifier rejected')
 r=await request(va,{method:'POST'});assert.equal(r.status,405);pass('unsupported method rejected')
 r=await request(va,{method:'OPTIONS'});assert.equal(r.status,204);assert.equal(r.headers.get('access-control-allow-origin'),'*');pass('CORS preserved')
 console.log('HTTP checks passed: '+checks.length)
}finally{await new Promise(resolve=>server.close(resolve))}
