import {changedRevisionKeys} from './focusRevisionNotice.mjs'

// A section payload and its revision must describe the same committed state.
// Separate REST requests can race a write by another computer. Never attach a
// newer revision to an older payload. Do not reuse navigation/inflight caches.
export async function readConsistentSaveSnapshot(keys,{readRevisions,readSections,attempts=2}){
 const wanted=[...new Set(keys)]
 const complete=(object)=>wanted.every(k=>Object.hasOwn(object||{},k))
 for(let attempt=0;attempt<attempts;attempt++){
   const before=await readRevisions(wanted)
   if(!complete(before))throw Error('Faltan revisiones de guardado; actualizá antes de continuar.')
   const snapshot=await readSections(wanted)
   if(!complete(snapshot?.data)||!complete(snapshot?.revisions))throw Error('La lectura de guardado está incompleta.')
   const after=await readRevisions(wanted)
   if(!complete(after))throw Error('Faltan revisiones de guardado; actualizá antes de continuar.')
   if(!changedRevisionKeys(wanted,before,after).length&&!changedRevisionKeys(wanted,before,snapshot.revisions).length)return {...snapshot,revisions:after}
 }
 throw Error('Otra computadora modificó los datos durante la lectura. Actualizá y repetí el cambio.')
}
