import unittest
import copy
from itertools import combinations
from shapely.geometry import box
from shapely.affinity import translate, rotate
from ironnest_sector import try_sector_growth
from ironnest_incremental import try_extend_one_complete_kit
from ironnest_compare import compare_growth

W,H,G=160,100,3

def kit(id,w,h,priority=1):
    return {'kitId':id,'figure':id,'priority':priority,'parts':[
        {'instanceId':f'{id}-{j}','kitId':id,'geom':box(0,0,w,h),'allowRotate':False}
        for j in range(2)]}

def pose(k,j,x,y):
    return {'kitId':k['kitId'],'instanceId':f"{k['kitId']}-{j}",'xCm':x/10,'yCm':y/10,'angle':0}

def validate(kits,poses):
    parts={p['instanceId']:p for k in kits for p in k['parts']}
    ids=[p['instanceId'] for p in poses]
    if len(ids)!=len(parts) or set(ids)!=set(parts):return {'ok':False},[]
    rows=[]
    for p in poses:
        part=parts[p['instanceId']]
        if p['kitId']!=part['kitId'] or p['angle']%360:return {'ok':False},[]
        g=translate(rotate(part['geom'],p['angle'],origin=(0,0)),10*p['xCm'],10*p['yCm'])
        if not box(0,0,W,H).covers(g):return {'ok':False},[]
        rows.append((p,g))
    gap=min((a.distance(b) for (_,a),(_,b) in combinations(rows,2)),default=999)
    return {'ok':gap>=G,'minimumMeasuredGapMm':gap},rows

def fixture():
    a,b,c=kit('a',4,4),kit('b',4,4),kit('strips',12,80)
    extra=kit('wide',60,35,2)
    seed=[pose(a,0,4,4),pose(a,1,152,4),pose(b,0,4,92),pose(b,1,152,92),
          pose(c,0,50,10),pose(c,1,100,10)]
    return [a,b,c],seed,extra

class SectorTests(unittest.TestCase):
    def test_sector_preserves_all_and_adds_one(self):
        old,seed,extra=fixture(); original=copy.deepcopy(seed)
        opts=dict(validate=validate,width_mm=W,height_mm=H,gap_mm=G)
        witness=seed[:4]+[pose(old[-1],0,90,10),pose(old[-1],1,120,10),
                        pose(extra,0,12,10),pose(extra,1,12,50)]
        self.assertTrue(validate(old+[extra],witness)[0]['ok'])
        direct,_=try_extend_one_complete_kit(old+[extra],seed,**opts)
        self.assertIsNone(direct)
        result,reason=try_sector_growth(old+[extra],seed,**opts)
        self.assertIsNotNone(result,reason)
        self.assertEqual(len(result),8)
        self.assertTrue(validate(old+[extra],result)[0]['ok'])
        self.assertEqual(seed,original)
        self.assertTrue({p['instanceId'] for p in seed}<={p['instanceId'] for p in result})

    def test_sector_opt_in_and_metrics(self):
        old,seed,extra=fixture()
        opts=dict(validate=validate,width_mm=W,height_mm=H,gap_mm=G)
        plain=compare_growth(old+[extra],seed,**opts)
        improved=compare_growth(old+[extra],seed,sector=True,**opts)
        self.assertFalse(plain['sectorSearch'])
        self.assertEqual(plain['best']['kitCount'],3)
        self.assertTrue(improved['sectorSearch'])
        self.assertEqual(improved['best']['strategy'],'sector')
        self.assertEqual(improved['best']['kitCount'],4)
        self.assertEqual(improved['best']['removedKitIds'],[])
        self.assertGreater(improved['best']['occupancyPct'],improved['baseline']['occupancyPct'])

    def test_sector_rejects_partial_and_zero_budget(self):
        old,seed,extra=fixture()
        opts=dict(validate=validate,width_mm=W,height_mm=H,gap_mm=G)
        self.assertIsNone(try_sector_growth(old+[extra],seed[:-1],**opts)[0])
        self.assertIsNone(try_sector_growth(old+[extra],seed,wall_seconds=0,**opts)[0])

if __name__=='__main__':unittest.main()
