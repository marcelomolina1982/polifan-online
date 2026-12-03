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

    def test_retry_can_find_new_candidate_without_losing_base(self):
        old,seed,extras=fixture()
        opts=dict(validate=validate,width_mm=W,height_mm=H,gap_mm=G)
        base=compare_growth(old+extras,seed,wall_seconds=0,**opts)
        with patch('ironnest_progressive.compare_growth',side_effect=[base,RuntimeError('a'),RuntimeError('b'),RuntimeError('c'),RuntimeError('d'),RuntimeError('e'),RuntimeError('f'),RuntimeError('g'),RuntimeError('h')]):
            r=progressive_growth(old+extras,seed,wall_seconds=30,retries=True,**opts)
        self.assertEqual(r['best'],r['baseline'])
        self.assertEqual(len(r['trace']),8)
        self.assertTrue(all(t['reason']=='error_de_busqueda' for t in r['trace']))

    def test_unknown_profile_is_rejected(self):
        old,seed,extras=fixture()
        with self.assertRaises(ValueError):
            compare_growth(old+extras,seed,validate=validate,width_mm=W,height_mm=H,gap_mm=G,profile='unknown')

if __name__=='__main__':unittest.main()
