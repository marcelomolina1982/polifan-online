"""Whole-plate rescue: retain every selected kit and add one complete kit."""
from collections import Counter
from copy import deepcopy
import time

def try_full_repack(kits, baseline, *, packer, certify, wall_seconds=12):
    if wall_seconds<=0 or baseline['kitCount']>=18:
        return None
    deadline=time.monotonic()+wall_seconds
    ids=set(baseline['selectedKitIds'])
    old=[k for k in kits if str(k['kitId']) in ids]
    counts=Counter(str(k['figure']).strip().casefold() for k in old)
    extras=[k for k in kits if str(k['kitId']) not in ids and
            counts[str(k['figure']).strip().casefold()]<max(counts.values())]
    extras.sort(key=lambda k:(counts[str(k['figure']).strip().casefold()],float(k['priority']),sum(p['geom'].area for p in k['parts']),str(k['kitId'])))
    for n,extra in enumerate(extras[:3]):
        remaining=deadline-time.monotonic()
        if remaining<=0:break
        selected=old+[extra]
        part_map={str(p['instanceId']):str(p['kitId']) for k in selected for p in k['parts']}
        def normalize(raw):
            if not isinstance(raw,list) or len(raw)!=len(part_map):return None
            out=[];seen=set()
            for p in raw:
                if not isinstance(p,dict):return None
                i=str(p.get('instanceId',''))
                if i not in part_map or i in seen:return None
                if p.get('kitId') is not None and str(p['kitId'])!=part_map[i]:return None
                seen.add(i);out.append({**p,'kitId':part_map[i]})
            return out
        def accept(raw):
            try:
                poses=normalize(raw)
                return poses is not None and certify(selected,poses)[0].get('ok',False)
            except (ValueError,TypeError,KeyError,OverflowError):
                return False
        raw=packer(deepcopy(selected),wall_seconds=remaining/max(1,min(3,len(extras))-n),max_attempts=3,seed=20261204+n,accept=accept)
        if raw is not None and accept(raw):
            return normalize(raw)
    return None
