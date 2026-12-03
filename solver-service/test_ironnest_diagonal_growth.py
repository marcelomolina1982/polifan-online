import unittest
import copy
from itertools import combinations
from shapely.geometry import box
from shapely.affinity import rotate, translate
from ironnest_incremental import _variants, _positions, try_extend_one_complete_kit
from ironnest_compare import compare_growth
import numpy as np

W=H=65
G=3

def make_kit(id, w, h, can_rotate=True):
    return {'kitId':id,'figure':id,'priority':1,'parts':[
      {'instanceId':f'{id}-{j}','kitId':id,'geom':box(0,0,w,h),'allowRotate':can_rotate}
      for j in range(2)]}

def pose(k,j,x,y):
    return {'instanceId':f"{k['kitId']}-{j}",'kitId':k['kitId'],'xCm':x/10,'yCm':y/10,'angle':0}

def certify(kits, placements):
    parts={p['instanceId']:p for k in kits for p in k['parts']}
    ids=[p['instanceId'] for p in placements]
    if len(ids)!=len(parts) or set(ids)!=set(parts):return {'ok':False},[]
    rows=[]
    for p in placements:
        part=parts[p['instanceId']]
        if not part['allowRotate'] and p['angle']%360!=0:return {'ok':False},[]
        g=translate(rotate(part['geom'],p['angle'],origin=(0,0)),10*p['xCm'],10*p['yCm'])
        if not box(0,0,W,H).covers(g):return {'ok':False},[]
        rows.append((p,g))
    gap=min((a.distance(b) for (_,a),(_,b) in combinations(rows,2)),default=999)
    return {'ok':gap>=G,'minimumMeasuredGapMm':gap},rows

def fixture():
    old=[make_kit('base-a',3,3,False),make_kit('base-b',3,3,False)]
    seed=[pose(old[0],0,2,2),pose(old[0],1,9,2),pose(old[1],0,2,9),pose(old[1],1,9,9)]
    extra=make_kit('long',66,3)
    return old,seed,extra

class DiagonalTests(unittest.TestCase):
    def test_full_turn_and_rotation_lock(self):
        _,_,extra=fixture()
        self.assertEqual({x[0] for x in _variants(extra['parts'][0],True)},set(range(0,360,15)))
        self.assertEqual([x[0] for x in _variants(extra['parts'][0])],[0,90])
        extra['parts'][0]['allowRotate']=False
        self.assertEqual([x[0] for x in _variants(extra['parts'][0],True)],[0])

    def test_candidates_reach_both_sides(self):
        shape=_variants(make_kit('tiny',5,5)['parts'][0])[0]
        picks=_positions(np.zeros((100,200),np.uint8),shape,G,count=12,spread=True)
        xs=[p[-2] for p in picks]
        self.assertLess(min(xs),30)
        self.assertGreater(max(xs),150)

    def test_diagonal_fits_when_orthogonal_cannot(self):
        old,seed,extra=fixture();original=copy.deepcopy(seed)
        opts=dict(validate=certify,width_mm=W,height_mm=H,gap_mm=G,wall_seconds=5)
        # Establish feasibility independently of the raster heuristic.
        witness=seed+[dict(pose(extra,0,58,5),angle=135),dict(pose(extra,1,58,15),angle=135)]
        self.assertTrue(certify(old+[extra],witness)[0]['ok'])
        direct,_=try_extend_one_complete_kit(old+[extra],seed,**opts)
        self.assertIsNone(direct)
        improved,reason=try_extend_one_complete_kit(old+[extra],seed,diagonal=True,**opts)
        self.assertIsNotNone(improved,reason)
        self.assertEqual(len(improved),6)
        self.assertTrue(certify(old+[extra],improved)[0]['ok'])
        self.assertTrue(all(p['angle']%90 for p in improved[-2:]))
        self.assertEqual(seed,original)

    def test_no_diagonal_when_rotation_locked(self):
        old,seed,extra=fixture()
        for p in extra['parts']:p['allowRotate']=False
        improved,_=try_extend_one_complete_kit(old+[extra],seed,validate=certify,width_mm=W,height_mm=H,gap_mm=G,diagonal=True,wall_seconds=2)
        self.assertIsNone(improved)

    def test_comparison_opt_in(self):
        old,seed,extra=fixture()
        opts=dict(validate=certify,width_mm=W,height_mm=H,gap_mm=G)
        baseline=compare_growth(old+[extra],seed,**opts)
        improved=compare_growth(old+[extra],seed,diagonal=True,**opts)
        self.assertFalse(baseline['diagonalSearch'])
        self.assertEqual(baseline['best']['kitCount'],2)
        self.assertTrue(improved['diagonalSearch'])
        self.assertEqual(improved['best']['kitCount'],3)
        self.assertEqual(improved['best']['pieceCount'],6)

if __name__=='__main__':unittest.main()
