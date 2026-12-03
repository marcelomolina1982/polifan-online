"""Compare IronNest strategies on deterministic irregular synthetic pieces.

No private SVGs, Render requests, customer records or production writes.
This is a diagnostic benchmark, not proof of better real-world packing.
"""
import json
import math
import time
from shapely.geometry import Polygon
from ironnest_benchmark_app import (
    _run_ironnest, _fastpack_rectangles, IRON_COMPACT_SETTINGS,
    IRON_COMPACT_DIAGONAL_SETTINGS, br
)

def make_irregular(index, width, height):
    points=[]
    for k in range(18):
        angle=2*math.pi*k/18
        radial=0.85+0.10*math.sin(3*angle+index*.63)+0.045*math.cos(5*angle+index*.23)
        points.append((
            width*0.5*(1+radial*math.cos(angle)),
            height*0.5*(1+radial*math.sin(angle))
        ))
    polygon=Polygon(points)
    assert polygon.is_valid and not polygon.is_empty
    x0,y0,_,_=polygon.bounds
    from shapely.affinity import translate
    return translate(polygon,xoff=-x0,yoff=-y0)

def main():
    kits=[]
    for kit_index in range(10):
        parts=[]
        for part_index in range(2):
            index=kit_index*2+part_index
            width=174+(index%5)*13
            height=98+(index%4)*8
            parts.append({
                'instanceId':f'synthetic-{kit_index}-part-{part_index}',
                'kitId':f'synthetic-{kit_index}',
                'geom':make_irregular(index,width,height),
                'allowRotate':True
            })
        kits.append({'kitId':f'synthetic-{kit_index}','parts':parts})

    def certification(placements):
        if not placements or len(placements)!=20:
            return {'certified':False,'pieces':len(placements or [])}
        validation,geometries=br._validate_layout(kits,placements)
        all_ids={p['instanceId'] for kit in kits for p in kit['parts']}
        placement_ids=[p.get('instanceId') for p in placements]
        certified=(
            bool(validation['ok']) and
            len(set(placement_ids))==len(all_ids) and
            set(placement_ids)==all_ids and
            validation['minimumMeasuredGapMm'] is not None and
            validation['minimumMeasuredGapMm']>=br.ABSOLUTE_MIN_GAP_MM
        )
        width=max(g.bounds[2] for _,g in geometries)-min(g.bounds[0] for _,g in geometries)
        area=sum(g.area for _,g in geometries)
        return {
            'certified':certified,'pieces':len(placements),
            'minimumGapMm':validation['minimumMeasuredGapMm'],
            'usedWidthMm':round(width,1),
            'occupancyPct':round(area/(1230*580)*100,2),
            'diagonalPieces':sum(
                0.001<((p['angle']%90)+90)%90<89.999
                for p in placements
            )
        }

    rows=[]
    start=time.monotonic()
    shelf=_fastpack_rectangles(kits)
    rows.append({'strategy':'shelf','seconds':round(time.monotonic()-start,2),**certification(shelf)})
    for name,settings in [
        ('orthogonal-4.5mm',IRON_COMPACT_SETTINGS),
        ('two-selective-diagonals-4.5mm',{**IRON_COMPACT_DIAGONAL_SETTINGS,'solver_gap_mm':4.5}),
        ('two-selective-diagonals-3.5mm',IRON_COMPACT_DIAGONAL_SETTINGS)
    ]:
        start=time.monotonic()
        try:
            positions,missing,_,_,_=_run_ironnest(
                kits,job_id=f'bench-{name}',
                settings=settings,timeout_seconds=12)
            result=certification(positions if not missing else [])
            result['missingPieces']=len(missing)
        except Exception as exc:
            result={'certified':False,'error':type(exc).__name__+': '+str(exc)[:160]}
        rows.append({'strategy':name,'seconds':round(time.monotonic()-start,2),**result})

    print('IRONNEST_SYNTHETIC_COMPARISON '+json.dumps(rows,ensure_ascii=False))
    assert len(rows)==4
    # Do not assert that the heuristic produces all pieces; report failures honestly.
    for r in rows:
        if r.get('certified'):
            assert r['pieces']==20 and r['minimumGapMm']>=3

if __name__ == '__main__':
    main()
