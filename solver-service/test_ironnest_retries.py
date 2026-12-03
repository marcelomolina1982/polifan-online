import unittest
from unittest.mock import patch
from collections import Counter
from test_ironnest_exchange import fixture, validate, W,H,G
from ironnest_profiles import order_extras, PROFILES
from ironnest_progressive import progressive_growth
from ironnest_compare import compare_growth

class RetryTests(unittest.TestCase):
    def test_profiles_change_candidate_order(self):
        old,seed,extras=fixture()
        from shapely.geometry import box
        extras[1]['parts'][0]['geom']=box(0,0,10,10)
        counts=Counter(k['figure'].casefold() for k in old)
        self.assertNotEqual(order_extras(extras,counts,'large_first'),order_extras(extras,counts,'small_first'))
        self.assertEqual(set(k['kitId'] for k in order_extras(extras,counts,'alternate')),set(k['kitId'] for k in extras))

    def test_all_profiles_are_bounded_and_traced(self):
        old,seed,extras=fixture()
        opts=dict(validate=validate,width_mm=W,height_mm=H,gap_mm=G)
        base=compare_growth(old+extras,seed,wall_seconds=0,**opts)
        calls=[]
        def fake(*a,**kw):
            if kw['wall_seconds']>0:
                calls.append((kw['profile'],kw['diagonal'],kw['wall_seconds']))
            return base
        with patch('ironnest_progressive.compare_growth',side_effect=fake):
            r=progressive_growth(old+extras,seed,wall_seconds=30,retries=True,**opts)
        self.assertEqual([x[0] for x in calls], [p for p in PROFILES for _ in range(2)])
        self.assertEqual(r['stopReason'],'perfiles_agotados')
        self.assertEqual(r['baseline'],r['best'])
        self.assertEqual([t['profile'] for t in r['trace']],[x[0] for x in calls])
        self.assertTrue(all(0<x[2]<=24 for x in calls))

    def test_retry_errors_preserve_base(self):
        old,seed,extras=fixture()
        opts=dict(validate=validate,width_mm=W,height_mm=H,gap_mm=G)
        base=compare_growth(old+extras,seed,wall_seconds=0,**opts)
        with patch('ironnest_progressive.compare_growth',side_effect=[base,RuntimeError('a'),RuntimeError('b'),RuntimeError('c'),RuntimeError('d'),RuntimeError('e'),RuntimeError('f'),RuntimeError('g'),RuntimeError('h')]):
            r=progressive_growth(old+extras,seed,wall_seconds=30,retries=True,**opts)
        self.assertEqual(r['best'],r['baseline'])
        self.assertEqual(len(r['trace']),8)
        self.assertTrue(all(t['reason']=='error_de_busqueda' for t in r['trace']))

    def test_alternative_profile_finds_candidate_beyond_first_four(self):
        from test_ironnest_exchange import kit
        old,seed,_=fixture()
        old=old[:2];seed=seed[:4]
        extras=[kit(i,f'oversize-{i}',i,230,110) for i in range(20,24)]
        extras.append(kit(24,'small-fit',100,10,10))
        opts=dict(validate=validate,width_mm=W,height_mm=H,gap_mm=G,diagonal=False,sector=False)
        # Disable exchange to isolate the direct candidate-order difference.
        with patch('ironnest_compare.try_exchange_one_for_two',return_value=(None,'disabled for test')):
            normal=progressive_growth(old+extras,seed,target=3,wall_seconds=10,**opts)
            retry=progressive_growth(old+extras,seed,target=3,wall_seconds=10,retries=True,**opts)
        self.assertEqual(normal['best']['kitCount'],2)
        self.assertEqual(retry['best']['kitCount'],3)
        self.assertEqual(retry['best']['addedKitIds'],['24'])
        self.assertEqual(retry['best']['removedKitIds'],[])
        self.assertTrue(validate(old+[extras[-1]],retry['best']['placements'])[0]['ok'])

    def test_certified_preview_uses_authoritative_trim(self):
        old,seed,extras=fixture()
        old[0]['parts'][0]['trimXmm']=13.5
        old[0]['parts'][0]['trimYmm']=2.5
        seed[0]['trimXCm']=999
        r=compare_growth(old+extras,seed,validate=validate,width_mm=W,height_mm=H,gap_mm=G,wall_seconds=0)
        expected=next(p for p in r['best']['placements'] if p['instanceId']==seed[0]['instanceId'])
        self.assertEqual(expected['trimXCm'],1.35)
        self.assertEqual(expected['trimYCm'],.25)
        self.assertGreater(r['best']['usedWidthMm'],0)

    def test_unknown_profile_is_rejected(self):
        old,seed,extras=fixture()
        with self.assertRaises(ValueError):
            compare_growth(old+extras,seed,validate=validate,width_mm=W,height_mm=H,gap_mm=G,profile='unknown')

if __name__=='__main__':unittest.main()
