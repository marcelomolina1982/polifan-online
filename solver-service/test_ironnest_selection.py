import unittest
from ironnest_selection import choose_balanced
from ironnest_compare import compare_growth
from test_ironnest_exchange import fixture, validate, W, H, G

def row(strategy,n,occ,models,repeat,removed=(),added=(),gap=4,ok=True,seconds=1):
    ids=set(str(i) for i in range(9))
    ids.difference_update(removed)
    ids.update(added)
    return dict(strategy=strategy,kitCount=n,pieceCount=n*2,occupancyPct=occ,
        distinctModels=models,maxModelRepeat=repeat,removedKitIds=list(removed),
        addedKitIds=list(added),selectedKitIds=sorted(ids),searchSeconds=seconds,
        layoutValidation=dict(ok=ok,minimumMeasuredGapMm=gap))

class SelectionTests(unittest.TestCase):
    def setUp(self):
        self.base=row('base',9,66.344,6,3)
        self.direct=row('direct',10,67.936,7,3,added=('9',))
        self.exchange=row('exchange',10,64.15,8,2,removed=('0',),added=('9','10'))
    def select(self,*c):
        return choose_balanced(self.base,c,gap_mm=3)
    def test_occupancy_regression_rejected(self):
        best,decisions=self.select(self.exchange,self.direct)
        self.assertIs(best,self.direct)
        self.assertIn('ocupacion_inferior_o_invalida',decisions[0]['reasons'])
    def test_fallback_when_no_improvement(self):
        best,_=self.select(self.exchange,None)
        self.assertIs(best,self.base)
    def test_preserve_incumbents_when_possible(self):
        self.exchange['occupancyPct']=72
        best,_=self.select(self.exchange,self.direct)
        self.assertIs(best,self.direct)
    def test_exchange_can_win_if_no_preserving_option(self):
        self.exchange['occupancyPct']=70
        best,_=self.select(self.exchange)
        self.assertIs(best,self.exchange)
    def test_gap_and_variety_guards(self):
        self.direct['layoutValidation']['minimumMeasuredGapMm']=2.99
        self.exchange['occupancyPct']=70
        self.exchange['maxModelRepeat']=4
        best,decisions=self.select(self.direct,self.exchange)
        self.assertIs(best,self.base)
        self.assertIn('geometria_no_certificada',decisions[0]['reasons'])
        self.assertIn('variedad_inferior',decisions[1]['reasons'])
    def test_id_and_piece_count_guards(self):
        self.direct['pieceCount']=19
        self.direct['addedKitIds']=[]
        best,decisions=self.select(self.direct)
        self.assertIs(best,self.base)
        self.assertIn('crecimiento_incompleto',decisions[0]['reasons'])
        self.assertIn('identificadores_inconsistentes',decisions[0]['reasons'])
    def test_integrated_opt_in_rejects_area_loss(self):
        old,seed,extras=fixture()
        opts=dict(validate=validate,width_mm=W,height_mm=H,gap_mm=G)
        plain=compare_growth(old+extras,seed,**opts)
        balanced=compare_growth(old+extras,seed,balanced=True,**opts)
        self.assertEqual(plain['best']['kitCount'],11)
        self.assertEqual(balanced['best']['kitCount'],10)
        self.assertTrue(balanced['balancedSelection'])
        self.assertIn('ocupacion_inferior_o_invalida',balanced['selectionDecisions'][0]['reasons'])
if __name__=='__main__':unittest.main()
