import copy
import unittest
from ironnest_compare import compare_growth
from test_ironnest_exchange import fixture, validate, W, H, G


class CompareTests(unittest.TestCase):
    def compare(self,kits,seed):
        return compare_growth(kits,seed,validate=validate,width_mm=W,height_mm=H,gap_mm=G)

    def test_certified_exchange_and_metrics(self):
        old,seed,extras=fixture()
        original=copy.deepcopy(seed)
        result=self.compare(old+extras,seed)
        self.assertTrue(result['benchmarkOnly'])
        self.assertTrue(result['improved'])
        self.assertEqual(result['baseline']['kitCount'],10)
        self.assertIsNone(result['direct'])
        self.assertEqual(result['best']['strategy'],'exchange')
        self.assertEqual(result['best']['kitCount'],11)
        self.assertEqual(result['best']['pieceCount'],22)
        self.assertEqual(result['best']['removedKitIds'],['9'])
        self.assertEqual(result['best']['addedKitIds'],['10','11'])
        self.assertGreaterEqual(result['best']['layoutValidation']['minimumMeasuredGapMm'],G)
        self.assertEqual(seed,original)

    def test_no_candidate_preserves_base(self):
        old,seed,extras=fixture()
        result=self.compare(old,seed)
        self.assertFalse(result['improved'])
        self.assertEqual(result['best'],result['baseline'])

    def test_partial_and_unknown_pieces_rejected(self):
        old,seed,extras=fixture()
        with self.assertRaises(ValueError):
            self.compare(old+extras,seed[:-1])
        invalid=copy.deepcopy(seed)
        invalid[0]['instanceId']='unknown'
        with self.assertRaises(ValueError):
            self.compare(old+extras,invalid)

    def test_wrong_kit_and_nonfinite_pose_rejected(self):
        old,seed,extras=fixture()
        invalid=copy.deepcopy(seed)
        invalid[0]['kitId']='wrong'
        with self.assertRaises(ValueError):
            self.compare(old+extras,invalid)
        invalid=copy.deepcopy(seed)
        invalid[0]['xCm']=float('nan')
        with self.assertRaises(ValueError):
            self.compare(old+extras,invalid)

    def test_reject_duplicate_ids_and_unset_priority(self):
        old,seed,extras=fixture()
        extras[0]['parts'][0]['instanceId']=old[0]['parts'][0]['instanceId']
        with self.assertRaises(ValueError):
            self.compare(old+extras,seed)
        old,seed,extras=fixture()
        extras[0]['priority']=float('inf')
        with self.assertRaises(ValueError):
            self.compare(old+extras,seed)

if __name__=='__main__': unittest.main()
