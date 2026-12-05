// The regular CAS merge detects conflicts by record ID. IronNest registrations
// also need unique job IDs and plate numbers across distinct record IDs.
const key=v=>String(v??'').trim()
export function finishedCutConflict(base=[],wanted=[],remote=[]){
 const previous=new Set(base.map(b=>key(b?.id)))
 const existing=[...remote]
 for(const b of wanted){
   if(previous.has(key(b?.id))||!b?.autoFinished||b.status!=='Terminada'||!key(b.sourceJobId))continue
   const id=key(b.id),job=key(b.sourceJobId),number=key(b.number)
   if(!id||!number)return 'Placa automática sin identificador o número.'
   const sameJob=existing.find(x=>key(x?.id)!==id&&key(x?.sourceJobId)===job)
   if(sameJob)return 'Este trabajo IronNest ya está registrado como placa #'+key(sameJob.number)+'. Actualizá antes de continuar.'
   if(existing.some(x=>key(x?.id)!==id&&key(x?.number)===number))return 'Otra computadora ya utilizó el número de placa #'+number+'. Actualizá y repetí el registro.'
   existing.push(b)
 }
 return ''
}
