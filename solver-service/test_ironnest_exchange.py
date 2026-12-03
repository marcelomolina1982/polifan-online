import copy
import unittest
from itertools import combinations
from shapely.geometry import box
from shapely.affinity import rotate, translate
from ironnest_incremental import try_extend_one_complete_kit
from ironnest_exchange import try_exchange_one_for_two

W,H,G=220,100,3

def kit(i, figure, priority, w,h):
    return dict(kitId=str(i),figure=figure,priority=priority,parts=[dict(instanceId=f'{i}-{j}',kitId=str(i),geom=box(0,0,w,h),allowRotate=False) for j in range(2)])

def place(k,j,x,y):
    return dict(instanceId=f'{k["kitId"]}-{j}',kitId=k['kitId'],xCm=x/10,yCm=y/10,angle=0)

def validate(kits,placements):
    parts={p['instanceId']:p for k in kits for p in k['parts']}
    ids=[p['instanceId'] for p in placements]
    if len(ids)!=len(parts) or set(ids)!=set(parts):return {'ok':False},[]
    rows=[]
    for p in placements:
        g=translate(rotate(parts[p['instanceId']]['geom'],p['angle'],origin=(0,0)),10*p['xCm'],10*p['yCm'])
        if not box(0,0,W,H).covers(g):return {'ok':False},[]
        rows.append((p,g))
    gap=min((a.distance(b) for (_,a),(_,b) in combinations(rows,2)),default=999)
    return {'ok':gap>=G,'minimumMeasuredGapMm':gap},rows

def fixture():
    old=[kit(i,f'model-{i}',10,15,15) for i in range(9)]
    victim=kit(9,'large',100,100,40)
    seed=[place(k,j,5+22*i,5+22*j) for i,k in enumerate(old) for j in range(2)]
    seed += [place(victim,0,5,52),place(victim,1,110,52)]
    return old+[victim],seed,[kit(10,'new-A',1,40,35),kit(11,'new-B',2,40,35)]

class ExchangeTests(unittest.TestCase):
    def test_exchange_reaches_eleven(self):
        old,seed,extras=fixture(); original=copy.deepcopy(seed)
        self.assertTrue(validate(old,seed)[0]['ok'])
        direct,_=try_extend_one_complete_kit(old+[extras[0]],seed,validate=validate,width_mm=W,height_mm=H,gap_mm=G,wall_seconds=2)
        self.assertIsNone(direct)
        final,reason=try_exchange_one_for_two(old+extras,seed,validate=validate,width_mm=W,height_mm=H,gap_mm=G)
        self.assertIsNotNone(final,reason);self.assertEqual(len(final),22)
        self.assertEqual(seed,original);self.assertTrue(validate(old[:-1]+extras,final)[0]['ok'])
    def test_no_priority_regression(self):
        old,seed,extras=fixture();extras[0]['priority']=101
        result,_=try_exchange_one_for_two(old+extras,seed,validate=validate,width_mm=W,height_mm=H,gap_mm=G)
        self.assertIsNone(result)
    def test_no_variety_regression(self):
        old,seed,extras=fixture();extras[0]['figure']=extras[1]['figure']=old[0]['figure']
        result,_=try_exchange_one_for_two(old+extras,seed,validate=validate,width_mm=W,height_mm=H,gap_mm=G)
        self.assertIsNone(result)
    def test_reject_partial_seed(self):
        old,seed,extras=fixture()
        result,_=try_exchange_one_for_two(old+extras,seed[:-1],validate=validate,width_mm=W,height_mm=H,gap_mm=G)
        self.assertIsNone(result)
    def test_zero_budget(self):
        old,seed,extras=fixture()
        result,_=try_exchange_one_for_two(old+extras,seed,validate=validate,width_mm=W,height_mm=H,gap_mm=G,wall_seconds=0)
        self.assertIsNone(result)

if __name__=='__main__':unittest.main()
