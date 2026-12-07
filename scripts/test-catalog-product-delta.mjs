import assert from 'node:assert/strict'
import {buildCatalogDelta,applyCatalogDelta,chooseCatalogDelta} from '../src/lib/catalogProductDelta.mjs'
const base=[{id:'a',price:7,image:'x'.repeat(50000),oldField:true},{id:'b',price:5,image:'y'.repeat(50000)}]
let after=[{...base[0],price:8},base[1]]
let d=chooseCatalogDelta(base,after)
assert.ok(d)
assert.deepEqual(d.updates,[{id:'a',create:false,set:{price:8},remove:[]}])
assert.ok(JSON.stringify(d).length<200)
assert.deepEqual(applyCatalogDelta(base,d),after)
after=[{id:'a',price:7,image:'new'},base[1]]
d=buildCatalogDelta(base,after)
assert.deepEqual(d.updates[0].remove,['oldField'])
assert.deepEqual(d.updates[0].set,{image:'new'})
assert.deepEqual(applyCatalogDelta(base,d),after)
after=[base[1],{id:'c',price:9,image:'new'}]
d=buildCatalogDelta(base,after)
assert.deepEqual(d.deletes,['a'])
assert.equal(d.updates[0].create,true)
assert.deepEqual(applyCatalogDelta(base,d),after)
assert.deepEqual(applyCatalogDelta(base,buildCatalogDelta(base,[base[1],base[0]])),[base[1],base[0]])
assert.equal(buildCatalogDelta(base,[base[0],base[0]]),null)
assert.equal(buildCatalogDelta(base,[{price:5}]),null)
assert.equal(chooseCatalogDelta([{id:'a'}],[{id:'a',price:8}]),null)
assert.throws(()=>applyCatalogDelta(base,{updates:[],deletes:[],order:['a','a']}))
assert.throws(()=>applyCatalogDelta(base,{updates:[{id:'a',create:true,set:{price:4},remove:[]}],deletes:[],order:['a','b']}))
assert.deepEqual(applyCatalogDelta(base,buildCatalogDelta(base,base)),base)
after=[{...base[0],oldField:undefined},base[1]]
d=buildCatalogDelta(base,after)
assert.deepEqual(d.updates[0].remove,['oldField'])
assert.deepEqual(applyCatalogDelta(base,d),JSON.parse(JSON.stringify(after)))
assert.equal(buildCatalogDelta(undefined,after),null)
console.log('catalog product delta checks passed')
