import copy
import unittest
from unittest.mock import patch
from test_ironnest_exchange import fixture, validate, W, H, G
from ironnest_progressive import progressive_growth
from ironnest_compare import compare_growth

class ProgressiveTests(unittest.TestCase):
    def test_growth_reuses_last_certified_plate(self):
        # Use a small seed on an otherwise empty plate; three extra kits fit.
        from shapely.geometry import box
        from shapely.affinity import rotate,translate
        from itertools import combinations
        kits=[{'kitId':str(i),'figure':str(i),'priority':i,'parts':[
              {'instanceId':f'{i}-{j}','kitId':str(i),'geom':box(0,0,10,10),'allowRotate':False}
              for j in range(2)]} for i in range(5)]
        seed=[{'kitId':str(i),'instanceId':f'{i}-{j}','xCm':(5+i*30+j*15)/10,'yCm':0.5,'angle':0}
              for i in range(2) for j in range(2)]
        def cert(ks,ps):
            by={p['instanceId']:p for k in ks for p in k['parts']}
            if len(ps)!=len(by) or {p['instanceId'] for p in ps}!=set(by):return {'ok':False},[]
            rows=[(p,translate(rotate(by[p['instanceId']]['geom'],p['angle'],origin=(0,0)),p['xCm']*10,p['yCm']*10)) for p in ps]
            gap=min((a.distance(b) for (_,a),(_,b) in combinations(rows,2)),default=999)
            return {'ok':gap>=3 and all(box(0,0,200,100).covers(g) for _,g in rows),'minimumMeasuredGapMm':gap},rows
        result=progressive_growth(kits,seed,validate=cert,width_mm=200,height_mm=100,gap_mm=3,target=5,wall_seconds=10)
        self.assertEqual(result['best']['kitCount'],5)
        self.assertEqual([t['to'] for t in result['trace'] if t['accepted']],[3,4,5])
        self.assertEqual(result['best']['pieceCount'],10)
        self.assertEqual(result['best']['removedKitIds'],[])
        self.assertEqual(result['stopReason'],'objetivo_alcanzado')
        self.assertTrue(cert(kits,result['best']['placements'])[0]['ok'])
    def test_zero_budget_validates_base(self):
        old,seed,extra=fixture()
        result=progressive_growth(old+extra,seed,validate=validate,width_mm=W,height_mm=H,gap_mm=G,wall_seconds=0)
        self.assertEqual(result['baseline'],result['best'])
        self.assertEqual(result['stopReason'],'presupuesto_agotado')
        with self.assertRaises(ValueError):
            progressive_growth(old+extra,seed[:-1],validate=validate,width_mm=W,height_mm=H,gap_mm=G,wall_seconds=0)
    def test_failed_search_preserves_base(self):
        old,seed,extra=fixture()
        original=copy.deepcopy(seed)
        opts=dict(validate=validate,width_mm=W,height_mm=H,gap_mm=G)
        base=compare_growth(old+extra,seed,wall_seconds=0,**opts)
        with patch('ironnest_progressive.compare_growth',side_effect=[base,RuntimeError('synthetic error'),RuntimeError('synthetic error')]):
            result=progressive_growth(old+extra,seed,wall_seconds=10,**opts)
        self.assertEqual(result['best'],result['baseline'])
        self.assertEqual(seed,original)
        self.assertEqual([t['reason'] for t in result['trace']],['error_de_busqueda','error_de_busqueda'])
    def test_invalid_budget_and_target(self):
        old,seed,extra=fixture()
        opts=dict(validate=validate,width_mm=W,height_mm=H,gap_mm=G)
        for bad in (-1,91,float('nan')):
            with self.assertRaises(ValueError):
                progressive_growth(old+extra,seed,wall_seconds=bad,**opts)
        with self.assertRaises(ValueError):
            progressive_growth(old+extra,seed,target=31,**opts)
    def test_budget_reserves_all_three_strategies(self):
        old,seed,extras=fixture()
        calls=[]
        def direct(*a,**kw):
            calls.append(('direct',kw['wall_seconds']))
            return None,'no fit'
        def sectors(*a,**kw):
            calls.append(('sector',kw['wall_seconds']))
            return None,'no fit'
        def exchange(*a,**kw):
            calls.append(('exchange',kw['wall_seconds']))
            return None,'no fit'
        with patch('ironnest_compare.try_extend_one_complete_kit',side_effect=direct), patch('ironnest_compare.try_sector_growth',side_effect=sectors), patch('ironnest_compare.try_exchange_one_for_two',side_effect=exchange):
            result=compare_growth(old+extras,seed,validate=validate,width_mm=W,height_mm=H,gap_mm=G,sector=True,balanced=True,fair_budget=True,wall_seconds=10)
        self.assertEqual([n for n,_ in calls][-2:],['sector','exchange'])
        self.assertTrue(all(0<t<=4 for _,t in calls))
        budget=result['strategyBudgetSeconds']
        self.assertLessEqual(sum(budget.values()),10.001)
        self.assertTrue(all(budget[x]>0 for x in ('direct','sector','exchange')))
        self.assertEqual(result['best'],result['baseline'])

    def test_progressive_reserves_diagonal(self):
        old,seed,extras=fixture()
        opts=dict(validate=validate,width_mm=W,height_mm=H,gap_mm=G)
        base=compare_growth(old+extras,seed,wall_seconds=0,**opts)
        calls=[]
        def fake(*a,**kw):
            if kw['wall_seconds']>0:
                calls.append((kw['diagonal'],kw['wall_seconds'],kw['fair_budget']))
            return base
        with patch('ironnest_progressive.compare_growth',side_effect=fake):
            result=progressive_growth(old+extras,seed,wall_seconds=10,**opts)
        self.assertEqual([c[0] for c in calls],[False,True])
        self.assertTrue(all(c[2] for c in calls))
        self.assertGreater(calls[1][1],0)
        self.assertLessEqual(sum(c[1] for c in calls),10.001)
        self.assertEqual(result['best'],result['baseline'])

if __name__=='__main__':unittest.main()
