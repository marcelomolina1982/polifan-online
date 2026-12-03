"""End-to-end Flask job API contract for progressive UI; synthetic data only."""
import copy
import json
import math
import os
import time
from itertools import combinations
from pathlib import Path
from shapely.geometry import box
from shapely.affinity import rotate, translate
from ironnest_benchmark_app import app, _industrial_kits

SVG='<svg xmlns="http://www.w3.org/2000/svg" width="80mm" height="80mm" viewBox="0 0 80 80"><rect x="10" y="15" width="40" height="35"/></svg>'

def make_kit(i):
    kid=f'api-demo-{i}'
    return {'kitId':kid,'figure':f'Synthetic {i}','priority':i,'parts':[
        {'kitId':kid,'instanceId':f'{kid}-part-{j}','role':'base' if j==0 else 'tapa',
         'svgText':SVG,'sourceWidthCm':8,'sourceHeightCm':8,'allowRotate':False}
        for j in range(2)]}

def run_job(client,payload):
    started=client.post('/ironnest/solve-start',json=payload)
    assert started.status_code==202 and started.json.get('ok'),started.json
    job=started.json['jobId']
    deadline=time.monotonic()+60
    while time.monotonic()<deadline:
        res=client.get('/ironnest/solve-status',query_string={'id':job})
        assert res.status_code in (200,202),res.json
        if res.status_code==200:
            assert res.json['jobId']==job
            return res.json
        time.sleep(.05)
    raise AssertionError('API job exceeded test deadline')

def assert_geometry(candidate,kits):
    by_id={p['instanceId']:p for k in kits for p in k['parts']}
    poses=candidate['placements']
    assert len(poses)==2*len(kits)==candidate['pieceCount']
    assert len({p['instanceId'] for p in poses})==len(poses)
    assert {p['instanceId'] for p in poses}==set(by_id)
    assert set(candidate['selectedKitIds'])=={k['kitId'] for k in kits}
    assert candidate['kitCount']==len(kits)
    cert=candidate['layoutValidation']
    assert cert['ok'] and cert['checkedPieces']==len(poses)
    assert not cert.get('outsidePlate') and not cert.get('gapViolations')
    assert cert['minimumMeasuredGapMm']>=3
    shapes=[]
    for p in poses:
        assert p['kitId']==by_id[p['instanceId']]['kitId']
        assert all(math.isfinite(p[key]) for key in ('xCm','yCm','angle','trimXCm','trimYCm'))
        assert p['angle']%360==0
        # SVG has a known, nonzero origin offset. Reconstruct precisely as
        # composeIndustrialSvg does, independently of the backend geometry.
        assert abs(p['trimXCm']-1)<.001 and abs(p['trimYCm']-1.5)<.001,p
        g=translate(box(10,15,50,50),-10*p['trimXCm'],-10*p['trimYCm'])
        g=translate(rotate(g,p['angle'],origin=(0,0)),10*p['xCm'],10*p['yCm'])
        assert box(0,0,1230,580).covers(g)
        shapes.append(g)
    min_gap=min(a.distance(b) for a,b in combinations(shapes,2))
    assert min_gap>=3-1e-6,min_gap
    assert abs(min_gap-cert['minimumMeasuredGapMm'])<.005
    assert abs(candidate['occupancyPct']-100*sum(g.area for g in shapes)/(1230*580))<.001
    assert abs(candidate['usedWidthMm']-(max(g.bounds[2] for g in shapes)-min(g.bounds[0] for g in shapes)))<.002

def main():
    kits=[make_kit(i) for i in range(12)]
    with app.test_client() as client:
        base=run_job(client,{'optimizationMode':'fast','kits':kits[:10]})
        assert base['ok'],base
        seed=base['result']['placements']
        assert len(seed)==20
        payload={'optimizationMode':'fast','kits':kits,'incumbentPlacements':seed,
                 'compareGrowthOnly':True,'progressiveSearch':True,'retryProfiles':True,
                 'balancedSelection':True,'sectorSearch':True,'diagonalSearch':True,
                 'targetComplete':12,'budgetSeconds':30}
        response=run_job(client,payload)
        assert response['ok'],response
        result=response['result']
        assert result['benchmarkOnly'] and result['progressiveSearch']
        assert result['baseline']['kitCount']==10
        assert result['best']['kitCount']==12,result['trace']
        assert [t['to'] for t in result['trace'] if t['accepted']]==[11,12]
        assert result['best']['removedKitIds']==[]
        assert not result.get('previewSvgUrl') and not result['best'].get('previewSvgUrl')
        assert_geometry(result['baseline'],kits[:10])
        assert_geometry(result['best'],kits)
        print('OK: actual Flask POST/poll 10 -> 11 -> 12, 24 parts, exact SVG offsets, clearance and no public progressive SVG')
        zero=run_job(client,{**payload,'budgetSeconds':0})
        assert zero['ok'] and zero['result']['baseline']==zero['result']['best']
        print('OK: zero budget preserves certified base')
        for name,invalid in [
            ('partial seed',{**payload,'incumbentPlacements':seed[:-1]}),
            ('invalid budget',{**payload,'budgetSeconds':91}),
            ('duplicate seed',{**payload,'incumbentPlacements':seed[:-1]+[seed[0]]}),
        ]:
            rejected=run_job(client,invalid)
            assert not rejected['ok'] and rejected['status']=='error',rejected
            assert not rejected['result'].get('best')
            print('OK: rejects '+name)
        no_priority=copy.deepcopy(payload);no_priority['kits'][-1].pop('priority')
        assert not run_job(client,no_priority)['ok']
        print('OK: rejects missing explicit priority')
        out=os.environ.get('IRONNEST_SYNTHETIC_API_JSON')
        if out:Path(out).write_text(json.dumps({'result':result,'kits':kits}),encoding='utf-8')

if __name__=='__main__':main()
