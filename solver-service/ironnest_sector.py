"""Bounded local repacking: add one complete kit, never remove an old kit."""
from collections import Counter
from itertools import combinations
from math import hypot
import time
from ironnest_incremental import try_extend_one_complete_kit
from ironnest_profiles import order_extras, order_groups


def _id(k):
    return str(k['kitId'])


def _model(k):
    return str(k['figure']).strip().casefold()


def _area(k):
    return sum(p['geom'].area for p in k['parts'])


def try_sector_growth(kits, seed, *, validate, width_mm, height_mm, gap_mm,
                      diagonal=False, wall_seconds=15, max_attempts=8, profile='default'):
    """Move at most two nearby old kits; return only a fully checked N+1."""
    deadline=time.monotonic()+max(0,wall_seconds)
    if not isinstance(seed,list) or not 2<=len(kits)<=30:
        return None,'Lote o placa base inválidos'
    ids=[str(p.get('instanceId') or '') for p in seed]
    by_kit={_id(k):{str(p['instanceId']) for p in k['parts']} for k in kits}
    all_ids=[str(p['instanceId']) for k in kits for p in k['parts']]
    if (len(by_kit)!=len(kits) or len(set(all_ids))!=len(all_ids)
            or len(ids)!=len(set(ids)) or not all(ids)
            or any(len(k['parts'])!=2 for k in kits)):
        return None,'Identificadores o kits inválidos'
    old=[k for k in kits if by_kit[_id(k)]<=set(ids)]
    if len(old)<2 or set().union(*(by_kit[_id(k)] for k in old))!=set(ids):
        return None,'Base incompleta'
    cert,rows=validate(old,seed)
    if not cert.get('ok') or len(rows)!=len(ids) or float(cert.get('minimumMeasuredGapMm') or 0)<gap_mm:
        return None,'Base no certificada'
    counts=Counter(_model(k) for k in old)
    extras=[k for k in kits if k not in old and counts[_model(k)]<max(counts.values())]
    extras.sort(key=lambda k:(counts[_model(k)],k['priority'],-_area(k)))
    if profile!='default':extras=order_extras(extras,counts,profile)
    if not extras:return None,'No hay figuras adicionales compatibles con variedad'
    centers={}
    for k in old:
        shapes=[g for p,g in rows if str(p['instanceId']) in by_kit[_id(k)]]
        centers[_id(k)]=(sum(g.centroid.x for g in shapes)/len(shapes),
                         sum(g.centroid.y for g in shapes)/len(shapes))
    def distance(a,b):
        x,y=centers[_id(a)];u,v=centers[_id(b)]
        return hypot(x-u,y-v)
    singles=[(k,) for k in sorted(old,key=lambda k:-_area(k))]
    pairs=sorted(combinations(old,2),key=lambda p:(distance(*p),-sum(_area(k) for k in p)))
    groups=[]
    # Interleave one-kit and two-kit sectors so neither monopolizes the budget.
    for i in range(max(len(singles),len(pairs))):
        if i<len(singles) and len(old)>1:groups.append(singles[i])
        if i<len(pairs) and len(old)>2:groups.append(pairs[i])
    opts=dict(validate=validate,width_mm=width_mm,height_mm=height_mm,gap_mm=gap_mm,diagonal=diagonal)
    attempted=0
    for group in order_groups(groups,profile):
        for extra in extras[:3]:
            if attempted>=max_attempts or time.monotonic()>=deadline:
                return None,'Presupuesto de redistribución agotado'
            attempted+=1
            removed=set().union(*(by_kit[_id(k)] for k in group))
            remaining=[k for k in old if k not in group]
            poses=[dict(p) for p in seed if str(p['instanceId']) not in removed]
            # Larger pieces first usually prevents small shapes blocking large gaps.
            order=sorted([extra,*group],key=lambda k:_area(k) if profile=='small_first' else -_area(k))
            if profile=='alternate':order=list(reversed(order))
            for k in order:
                budget=min(3.0,deadline-time.monotonic())
                if budget<=0:break
                result,_=try_extend_one_complete_kit(remaining+[k],poses,wall_seconds=budget,**opts)
                if result is None:break
                poses=result;remaining.append(k)
            else:
                expected=set(ids)|by_kit[_id(extra)]
                received=[str(p.get('instanceId') or '') for p in poses]
                if len(received)!=len(expected) or set(received)!=expected:continue
                final,final_rows=validate(old+[extra],poses)
                if final.get('ok') and len(final_rows)==len(received) and float(final.get('minimumMeasuredGapMm') or 0)>=gap_mm:
                    return poses,'Redistribución local certificada sin eliminar figuras'
    return None,'No se encontró redistribución local certificada'
