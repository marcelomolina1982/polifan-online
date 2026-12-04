"""Real raster rescue and progressive integration; no production service."""
from unittest.mock import patch
from test_ironnest_progressive_api import make_kit, assert_geometry
from ironnest_benchmark_app import _industrial_kits, _raster_pack_outlines, _fastpack_rectangles
import benchmark_routes as br
from ironnest_compare import compare_growth
from ironnest_progressive import progressive_growth

def main():
    raw=[make_kit(i) for i in range(4)]
    kits=_industrial_kits({'kits':raw},detailed=True)
    for k in kits:k['priority']=1
    seed=_fastpack_rectangles(kits[:3])
    by_id={str(p['instanceId']):str(k['kitId']) for k in kits for p in k['parts']}
    seed=[{**p,'kitId':by_id[p['instanceId']]} for p in seed]
    opts=dict(validate=br._validate_layout,width_mm=br.PLATE_WIDTH_MM,height_mm=br.PLATE_HEIGHT_MM,gap_mm=br.ABSOLUTE_MIN_GAP_MM)
    result=compare_growth(kits,seed,balanced=True,repack_only=True,repack=_raster_pack_outlines,wall_seconds=12,**opts)
    assert result['best']['kitCount']==4,result
    assert result['best']['strategy']=='full_repack'
    assert result['best']['removedKitIds']==[]
    assert_geometry(result['best'],raw)
    print('PASS real raster repack: 3 -> 4 kits, 8 pieces, strict geometry')
    def invalid(selected,**kwargs):
        return [dict(p,kitId='wrong') for p in seed]+[dict(seed[0]),dict(seed[1])]
    bad=compare_growth(kits,seed,balanced=True,repack_only=True,repack=invalid,wall_seconds=5,**opts)
    assert bad['best']==bad['baseline']
    print('PASS invalid/duplicate kit poses preserve seed')
    def never(selected,**kwargs):return None
    failed=compare_growth(kits,seed,balanced=True,repack_only=True,repack=never,wall_seconds=5,**opts)
    assert failed['best']==failed['baseline']
    print('PASS no result preserves seed')
    zero=compare_growth(kits,seed,balanced=True,repack_only=True,repack=lambda *a,**k: (_ for _ in ()).throw(AssertionError('called')),wall_seconds=0,**opts)
    assert zero['best']==zero['baseline']
    print('PASS zero budget does not invoke packer')
    # Force incremental strategies to fail so the actual raster fallback is exercised.
    with patch('ironnest_compare.try_extend_one_complete_kit',return_value=(None,'fixture')),patch('ironnest_compare.try_exchange_one_for_two',return_value=(None,'fixture')),patch('ironnest_compare.try_sector_growth',return_value=(None,'fixture')):
        progressive=progressive_growth(kits,seed,target=4,wall_seconds=30,repack=_raster_pack_outlines,retries=True,**opts)
    assert progressive['best']['kitCount']==4,progressive['trace']
    assert progressive['best']['strategy']=='full_repack'
    assert any(t.get('accepted') and t.get('profile')=='full_repack' for t in progressive['trace'])
    assert_geometry(progressive['best'],raw)
    print('PASS progressive fallback after all profiles retains every incumbent')
    raw[3]['figure']=raw[0]['figure']
    kits2=_industrial_kits({'kits':raw},detailed=True)
    for k in kits2:k['priority']=1
    no_repeat=compare_growth(kits2,seed,balanced=True,repack_only=True,repack=lambda *a,**k: (_ for _ in ()).throw(AssertionError('repeat should not be tried')),wall_seconds=5,**opts)
    assert no_repeat['best']==no_repeat['baseline']
    print('PASS diversity guard prevents increased model repetition')

if __name__=='__main__':main()
