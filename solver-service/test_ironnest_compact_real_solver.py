"""Exercise the actual IronNest geometry library with only synthetic shapes."""
from shapely.geometry import box
from ironnest_benchmark_app import _run_ironnest, IRON_COMPACT_DIAGONAL_SETTINGS, br

def main():
    kits=[]
    for i in range(2):
        kits.append({'kitId':f'synthetic-{i}','parts':[
            {'instanceId':f'synthetic-{i}-a','geom':box(0,0,155,48),'allowRotate':True},
            {'instanceId':f'synthetic-{i}-b','geom':box(0,0,145,42),'allowRotate':True}
        ]})
    placements,missing,elapsed,total,vertices=_run_ironnest(
        kits,job_id='isolated-diagonal-rotation',
        settings=IRON_COMPACT_DIAGONAL_SETTINGS,
        timeout_seconds=25)
    assert total==4 and len(placements)==4 and not missing, (total,missing,placements)
    cert,rows=br._validate_layout(kits,placements)
    assert cert['ok'] and cert['minimumMeasuredGapMm']>=3,cert
    assert all(0<=p['angle']<360 for p in placements),placements
    print(f"OK: real IronNest library placed 4 synthetic components, gap {cert['minimumMeasuredGapMm']} mm, angles {[p['angle'] for p in placements]}, runtime {elapsed}s")

if __name__=='__main__':
    main()
