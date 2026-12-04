"""Progressive benchmark, preserving the last independently certified plate."""
from copy import deepcopy
from math import isfinite
import time
from ironnest_compare import compare_growth
from ironnest_selection import choose_balanced
from ironnest_profiles import PROFILES


def progressive_growth(kits, seed, *, validate, width_mm, height_mm, gap_mm,
                       target=20, wall_seconds=60, diagonal=True, sector=True, retries=False, repack=None):
    if isinstance(target,bool) or not isinstance(target,int) or not 2<=target<=30:
        raise ValueError('Objetivo entre 2 y 30 figuras')
    if not isinstance(wall_seconds,(int,float)) or not isfinite(wall_seconds) or not 0<=wall_seconds<=90:
        raise ValueError('Presupuesto entre 0 y 90 segundos')
    start=time.monotonic()
    deadline=start+wall_seconds
    opts=dict(validate=validate,width_mm=width_mm,height_mm=height_mm,gap_mm=gap_mm,balanced=True)
    # Validate input and seed even if target is already met or the budget is zero.
    initial=compare_growth(kits,deepcopy(seed),wall_seconds=0,**opts)
    original=deepcopy(initial['baseline'])
    best=deepcopy(original)
    trace=[]
    stop='objetivo_alcanzado'
    target=min(target,len(kits))
    profiles=PROFILES if retries else ('default',)
    profile_index=0
    # Each successful iteration must add exactly one complete kit.
    while best['kitCount']<target:
        remaining=deadline-time.monotonic()
        if remaining<=0:
            stop='presupuesto_agotado';break
        profile=profiles[profile_index]
        stage_start=time.monotonic()
        current=deepcopy(best)
        modes=[False,True] if diagonal else [False]
        # Reserve diagonal rescue time instead of giving the first mode the whole stage.
        # Share the remaining budget across untried profiles, not just modes.
        reserve=min(12,remaining*.25) if repack is not None else 0
        stage_budget=min(24,max(0,remaining-reserve)/(len(profiles)-profile_index))
        mode_caps=[stage_budget*.55,stage_budget*.45] if diagonal else [stage_budget]
        accepted=False
        for use_diagonal,mode_cap in zip(modes,mode_caps):
            remaining=deadline-time.monotonic()
            if remaining<=0:break
            try:
                result=compare_growth(kits,deepcopy(current['placements']),
                    wall_seconds=min(mode_cap,remaining),rescue_only=True,fair_budget=True,
                    diagonal=use_diagonal,sector=sector,profile=profile,**opts)
                candidate=result['best']
                # Re-certify candidate using original geometric validation.
                checked=compare_growth(kits,deepcopy(candidate['placements']),wall_seconds=0,**opts)['baseline']
                checked.update(strategy=candidate['strategy'],
                    addedKitIds=sorted(set(checked['selectedKitIds'])-set(current['selectedKitIds'])),
                    removedKitIds=sorted(set(current['selectedKitIds'])-set(checked['selectedKitIds'])))
                valid,decisions=choose_balanced(current,[checked],gap_mm=gap_mm)
                if valid is current or checked['kitCount']!=current['kitCount']+1:
                    trace.append({'from':current['kitCount'],'to':current['kitCount'],
                                  'profile':profile,'diagonal':use_diagonal,'accepted':False,
                                  'reason':'sin_mejora_certificada'})
                    continue
                # Do not replace an original or previously selected kit with a
                # less urgent one, even if a buggy candidate bypassed exchange.
                by_id={str(k['kitId']):k for k in kits}
                removed=checked['removedKitIds'];added=checked['addedKitIds']
                if removed and max(by_id[i]['priority'] for i in added)>min(by_id[i]['priority'] for i in removed):
                    trace.append({'from':current['kitCount'],'to':current['kitCount'],
                                  'profile':profile,'diagonal':use_diagonal,'accepted':False,'reason':'prioridad_inferior'})
                    continue
                best=deepcopy(checked)
                trace.append({'from':current['kitCount'],'to':best['kitCount'],
                              'profile':profile,'diagonal':use_diagonal,'accepted':True,'strategy':best['strategy'],
                              'occupancyPct':best['occupancyPct'],
                              'seconds':round(time.monotonic()-stage_start,3),
                              'strategyBudgetSeconds':result.get('strategyBudgetSeconds',{})})
                accepted=True;break
            except Exception as exc:
                # Invalid initial data is rejected above. Failed later attempts
                # cannot erase a previously certified plate.
                trace.append({'from':current['kitCount'],'to':current['kitCount'],
                              'profile':profile,'diagonal':use_diagonal,'accepted':False,'reason':'error_de_busqueda',
                              'errorType':type(exc).__name__})
                continue
        if accepted:
            profile_index=0
        elif time.monotonic()>=deadline:
            stop='presupuesto_agotado';break
        elif profile_index+1<len(profiles):
            profile_index+=1
            continue
        else:
            if repack is not None and deadline>time.monotonic():
                try:
                    result=compare_growth(kits,deepcopy(best['placements']),wall_seconds=min(12,deadline-time.monotonic()),
                        repack=repack,repack_only=True,**opts)
                    candidate=result['best']
                    if candidate['kitCount']==best['kitCount']+1 and set(best['selectedKitIds'])<=set(candidate['selectedKitIds']):
                        trace.append({'from':best['kitCount'],'to':candidate['kitCount'],'profile':'full_repack','accepted':True,
                                      'strategy':'full_repack','occupancyPct':candidate['occupancyPct']})
                        best=deepcopy(candidate);profile_index=0;continue
                    trace.append({'from':best['kitCount'],'to':best['kitCount'],'profile':'full_repack','accepted':False,'reason':'sin_mejora_certificada'})
                except Exception as exc:
                    trace.append({'from':best['kitCount'],'to':best['kitCount'],'profile':'full_repack','accepted':False,'reason':'error_de_busqueda','errorType':type(exc).__name__})
            stop='perfiles_agotados' if retries else 'sin_mejora_certificada'
            break
    best['addedKitIds']=sorted(set(best['selectedKitIds'])-set(original['selectedKitIds']))
    best['removedKitIds']=sorted(set(original['selectedKitIds'])-set(best['selectedKitIds']))
    return {'ok':True,'benchmarkOnly':True,'progressiveSearch':True,
            'retryProfiles':list(profiles),'fullRepackSearch':repack is not None,'baseline':original,'best':best,'target':target,'trace':trace,'stopReason':stop,
            'improved':best['kitCount']>original['kitCount'],
            'budgetSeconds':wall_seconds,'elapsedSeconds':round(time.monotonic()-start,3)}
