import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {createVariantHandler} from './catalog-variant-http-handler.mjs'
const a='h-'+'a'.repeat(64)+'-'+'b'.repeat(64), b='h-'+'c'.repeat(64)+'-'+'d'.repeat(64)
const bytes=Uint8Array.from(Buffer.from('52494646080000005745425041424344','hex'))
let version=a,visible=true,metaCalls=0,bodyCalls=0,swap=false,fail=false
const handler=createVariantHandler({
 readMeta:async(id,size,v)=>{metaCalls++;if(fail)throw Error('test');const r=id==='demo'&&visible&&v===version?{version,bytes:bytes.length}:null;if(swap){version=b;swap=false}return r},
 readBody:async(id,size,v)=>{bodyCalls++;if(fail)throw Error('test');return id==='demo'&&visible&&v===version?{version,bytes}:null}
})
const server=createServer(async(req,res)=>{const result=await handler(new Request('http://localhost'+req.url,{method:req.method,headers:req.headers}));res.writeHead(result.status,Object.fromEntries(result.headers));res.end(Buffer.from(await result.arrayBuffer()))})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const url='http://127.0.0.1:'+server.address().port+'/variant?id=demo&size=480&v='
const get=(v,o={})=>fetch(url+v,o)
try{
 let r=await get(a);assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'image/webp');assert.deepEqual(new Uint8Array(await r.arrayBuffer()),bytes);assert.equal(bodyCalls,1);assert.equal(metaCalls,0);console.log('PASS 1: GET only reads exact version bytes')
 const tag=r.headers.get('etag');assert.match(r.headers.get('cache-control'),/max-age=3600/)
 r=await get(a,{method:'HEAD'});assert.equal(r.status,200);assert.equal(bodyCalls,1);assert.equal(metaCalls,1);console.log('PASS 2: HEAD is metadata only')
 r=await get(a,{headers:{'If-None-Match':tag}});assert.equal(r.status,304);assert.equal(bodyCalls,1);console.log('PASS 3: 304 does not read body')
 r=await get(a,{headers:{'If-None-Match':'W/'+tag}});assert.equal(r.status,304);console.log('PASS 4: weak ETag validated')
 swap=true;r=await get(a,{headers:{'If-None-Match':'"wrong"'}});assert.equal(r.status,404);assert.equal(r.headers.get('cache-control'),'no-store');console.log('PASS 5: concurrent replacement cannot serve stale URL')
 r=await get(a);assert.equal(r.status,404);r=await get(b);assert.equal(r.status,200);console.log('PASS 6: replacement requires new version')
 visible=false;r=await get(b,{headers:{'If-None-Match':'"'+b+'"'}});assert.equal(r.status,404);console.log('PASS 7: hidden product cannot return 304')
 visible=true;fail=true;r=await get(b);assert.equal(r.status,503);assert.equal(r.headers.get('cache-control'),'no-store');fail=false;console.log('PASS 8: temporary failures not cached')
 r=await get('bad');assert.equal(r.status,400);r=await fetch(url.replace('size=480','size=900')+b);assert.equal(r.status,400);console.log('PASS 9: invalid size/version rejected')
 r=await get(b,{method:'POST'});assert.equal(r.status,405);r=await get(b,{method:'OPTIONS'});assert.equal(r.status,204);console.log('PASS 10: read-only HTTP and CORS')
}finally{await new Promise(r=>server.close(r))}
