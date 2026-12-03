"""Exercise the actual IronNest geometry library with only synthetic shapes."""
from shapely.geometry import box, Polygon
from ironnest_benchmark_app import _run_ironnest, _select_ironnest_diagonal_indices, IRON_COMPACT_DIAGONAL_SETTINGS, br

def main():
    # Near-square concave parts (like many polifan contours) deserve a diagonal
    # candidate even though width/height is much less than the old 1.6 cutoff.
    concave=Polygon([(0,0),(100,0),(100,100),(90,100),(90,20),
                     (10,20),(10,100),(0,100)])
    assert concave.is_valid and concave.area<.5*100*100
    choices=_select_ironnest_diagonal_indices([
        {'parts':[{'geom':concave,'allowRotate':True},
                  {'geom':box(0,0,100,100),'allowRotate':True},
                  {'geom':box(0,0,160,48),'allowRotate':True}]}
    ],limit=2)
    assert choices==[0,2],choices
    assert _select_ironnest_diagonal_indices([
        {'parts':[{'geom':concave,'allowRotate':False},
                  {'geom':box(0,0,100,100),'allowRotate':True}]}
    ],limit=2)==[]
    # A round/square frame can contain a huge empty inner opening, but the
    # external contour does not gain anything by diagonal rotation.
    ring=Polygon([(0,0),(100,0),(100,100),(0,100)],
        holes=[[(6,6),(94,6),(94,94),(6,94)]])
    assert ring.is_valid
    assert _select_ironnest_diagonal_indices([
        {'parts':[{'geom':ring,'allowRotate':True},
                  {'geom':concave,'allowRotate':True}]}
    ],limit=2)==[1], 'Inner cutout incorrectly chosen over concave external outline'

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
