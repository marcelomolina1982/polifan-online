"""Search acceleration is only an approximation. Dense SVG cert is unchanged.

Synthetic-only input, no user orders or original customer SVGs.
"""
import math
from shapely.geometry import Polygon
import ironnest_benchmark_app as m

assert m._search_simplification_mm(24)==m.IRON_SIMPLIFY_MM
assert m._search_simplification_mm(30)>=1.5
assert m._search_simplification_mm(36)>=m._search_simplification_mm(30)
# Wavy outline has lots of vertices which make exact NFP search expensive.
bottom=[(float(x),float(8+1.9*math.sin(x*0.91))) for x in range(0,180)]
top=[(float(x),float(78+1.9*math.sin(x*0.88))) for x in range(179,-1,-1)]
shape=Polygon(bottom+top)
assert shape.is_valid and shape.area>0
normal=m._outline(shape,m._search_simplification_mm(24))
coarse=m._outline(shape,m._search_simplification_mm(30))
assert len(coarse)<len(normal),(len(normal),len(coarse))
# The exact original Polygon has not been transformed or replaced.
assert shape.area==Polygon(bottom+top).area
assert m.br.ABSOLUTE_MIN_GAP_MM>=3.0
print(f'OK: search-only polygon reduced {len(normal)} -> {len(coarse)} vertices; original exact polygon unchanged')

# Force a very small valid raster problem; reject every candidate. The
# algorithm must not return an uncertified raster arrangement.
pieces=[{'kitId':'synthetic','parts':[
    {'instanceId':f'p{i}','geom':Polygon([(0,0),(30,0),(30,30),(0,30)]),'allowRotate':True}
    for i in range(2)
]}]
times=[]
result=m._raster_pack_outlines(pieces,max_attempts=2,wall_seconds=8,
                              accept=lambda placement:(times.append(len(placement)) or False))
assert result is None
assert times and all(n==2 for n in times),times
print('OK: rejected raster candidates never escape as a certified result')
