import assert from 'node:assert/strict'
import {catalogImageDimensions,selectCatalogEncoding,optimizeCatalogImage} from '../src/lib/catalogImageOptimize.mjs'
const b=(type,size)=>({type,size})
assert.deepEqual(catalogImageDimensions(3200,1600),{width:1600,height:800})
assert.deepEqual(catalogImageDimensions(800,1600),{width:800,height:1600})
assert.deepEqual(catalogImageDimensions(300,100),{width:300,height:100})
assert.throws(()=>catalogImageDimensions(0,100))
assert.equal(selectCatalogEncoding(b('image/jpeg',100),b('image/webp',60)).type,'image/webp')
assert.equal(selectCatalogEncoding(b('image/jpeg',100),b('image/webp',95)).type,'image/jpeg')
assert.equal(selectCatalogEncoding(b('image/jpeg',100),b('image/png',10)).type,'image/jpeg')
assert.equal(selectCatalogEncoding(b('image/jpeg',100),b('image/webp',80),b('image/jpeg',50)).size,50)
assert.equal(selectCatalogEncoding(null,b('image/webp',50)).size,50)
assert.equal(selectCatalogEncoding(null,null),null)
const run=async({source=b('image/jpeg',1000),width=3200,height=1600,jpeg=b('image/jpeg',400),webp=b('image/webp',200)}={})=>{
  let closed=0,drawn=[],white=[]
  const ctx={fillRect:(...a)=>white.push(a),drawImage:(...a)=>drawn.push(a)}
  const canvas={getContext:()=>ctx,toBlob:(cb,type)=>cb(type==='image/webp'?webp:jpeg)}
  const result=await optimizeCatalogImage(source,{decode:async()=>({width,height,close:()=>closed++}),makeCanvas:()=>canvas})
  assert.equal(closed,1);assert.equal(ctx.fillStyle,'#fff')
  assert.deepEqual(white[0],[0,0,result.width,result.height]);assert.deepEqual(drawn[0].slice(1),[0,0,result.width,result.height])
  return result
}
assert.equal((await run()).blob.type,'image/webp')
assert.equal((await run({webp:null})).blob.type,'image/jpeg')
assert.equal((await run({width:800,height:400,source:b('image/jpeg',100)})).blob.size,100)
assert.equal((await run({width:800,height:400,source:b('image/png',100),webp:b('image/png',50)})).blob.type,'image/jpeg')
await assert.rejects(()=>run({jpeg:null,webp:null}))
console.log('catalog image optimizer: 15 checks passed')
