"""Progressive benchmark, preserving the last independently certified plate."""
from copy import deepcopy
from math import isfinite
import time
from ironnest_compare import compare_growth
from ironnest_selection import choose_balanced


def progressive_growth(kits, seed, *, validate, width_mm, height_mm, gap_mm,
                       target=20, wall_seconds=60, diagonal=True, sector=True):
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
    # Each successful iteration must add exactly one complete kit.
    while best['kitCount']<target:
        remaining=deadline-time.monotonic()
        if remaining<=0:
            stop='presupuesto_agotado';break
        stage_start=time.monotonic()
        current=deepcopy(best)
        modes=[False,True] if diagonal else [False]
        # Reserve diagonal rescue time instead of giving the first mode the whole stage.
        stage_budget=min(24,remaining)
        mode_caps=[stage_budget*.55,stage_budget*.45] if diagonal else [stage_budget]
        accepted=False
        for use_diagonal,mode_cap in zip(modes,mode_caps):
            remaining=deadline-time.monotonic()
            if remaining<=0:break
            try:
                result=compare_growth(kits,deepcopy(current['placements']),
                    wall_seconds=min(mode_cap,remaining),rescue_only=True,fair_budget=True,
                    diagonal=use_diagonal,sector=sector,**opts)
                candidate=result['best']
                # Re-certify candidate using original geometric validation.
                checked=compare_growth(kits,deepcopy(candidate['placements']),wall_seconds=0,**opts)['baseline']
                checked.update(strategy=candidate['strategy'],
                    addedKitIds=sorted(set(checked['selectedKitIds'])-set(current['selectedKitIds'])),
                    removedKitIds=sorted(set(current['selectedKitIds'])-set(checked['selectedKitIds'])))
                valid,decisions=choose_balanced(current,[checked],gap_mm=gap_mm)
                if valid is current or checked['kitCount']!=current['kitCount']+1:
                    trace.append({'from':current['kitCount'],'to':current['kitCount'],
                                  'diagonal':use_diagonal,'accepted':False,
                                  'reason':'sin_mejora_certificada'})
                    continue
                # Do not replace an original or previously selected kit with a
                # less urgent one, even if a buggy candidate bypassed exchange.
                by_id={str(k['kitId']):k for k in kits}
                removed=checked['removedKitIds'];added=checked['addedKitIds']
                if removed and max(by_id[i]['priority'] for i in added)>min(by_id[i]['priority'] for i in removed):
                    trace.append({'from':current['kitCount'],'to':current['kitCount'],
                                  'diagonal':use_diagonal,'accepted':False,'reason':'prioridad_inferior'})
                    continue
                best=deepcopy(checked)
                trace.append({'from':current['kitCount'],'to':best['kitCount'],
                              'diagonal':use_diagonal,'accepted':True,'strategy':best['strategy'],
                              'occupancyPct':best['occupancyPct'],
                              'seconds':round(time.monotonic()-stage_start,3),
                              'strategyBudgetSeconds':result.get('strategyBudgetSeconds',{})})
                accepted=True;break
            except Exception as exc:
                # Invalid initial data is rejected above. Failed later attempts
                # cannot erase a previously certified plate.
                trace.append({'from':current['kitCount'],'to':current['kitCount'],
                              'diagonal':use_diagonal,'accepted':False,'reason':'error_de_busqueda',
                              'errorType':type(exc).__name__})
                continue
        if not accepted:
            stop='presupuesto_agotado' if time.monotonic()>=deadline else 'sin_mejora_certificada'
            break
    best['addedKitIds']=sorted(set(best['selectedKitIds'])-set(original['selectedKitIds']))
    best['removedKitIds']=sorted(set(original['selectedKitIds'])-set(best['selectedKitIds']))
    return {'ok':True,'benchmarkOnly':True,'progressiveSearch':True,
            'baseline':original,'best':best,'target':target,'trace':trace,'stopReason':stop,
            'improved':best['kitCount']>original['kitCount'],
            'budgetSeconds':wall_seconds,'elapsedSeconds':round(time.monotonic()-start,3)}
