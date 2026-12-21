"""Dependency-free checks for the rectangle proposal, independent of certification."""
import ast
import random
from pathlib import Path
from types import SimpleNamespace

br=SimpleNamespace(GAP_MM=3, PLATE_WIDTH_MM=1230, PLATE_HEIGHT_MM=580)
source=Path(__file__).with_name('ironnest_benchmark_app.py').read_text()
node=next(n for n in ast.parse(source).body if isinstance(n,ast.FunctionDef) and n.name=='_pack_bounds')
exec(compile(ast.Module(body=[node],type_ignores=[]),'bounds','exec'))

def verify(sizes,rotate=True,expect=True):
    parts=[dict(instanceId=str(i),geom=SimpleNamespace(bounds=(-1,2,w-1,h+2)),allowRotate=rotate)
           for i,(w,h) in enumerate(sizes)]
    poses=_pack_bounds([dict(parts=parts)])
    if expect is not None: assert bool(poses)==expect
    if not poses: return
    assert len(poses)==len(parts)
    assert {p['instanceId'] for p in poses}=={p['instanceId'] for p in parts}
    boxes=[]
    for p in poses:
        w,h=sizes[int(p['instanceId'])]
        x,y=10*p['xCm'],10*p['yCm']
        if p['angle']==90:
            assert rotate
            x-=h+2
            y-=1
            w,h=h,w
        else:
            assert p['angle']==0
            x-=1
            y+=2
        assert min(x,y,1230-x-w,580-y-h)>=3.49999
        for a,b,c,d in boxes:
            assert max(x-c,y-d,a-x-w,b-y-h)>=3.49999
        boxes.append((x,y,x+w,y+h))

def test_proposals():
    verify([(120,240)]*6+[(130,220)]*4+[(140,220)]*4+[(169,204)]*4)
    verify([(150,190)]*20)
    verify([(150,900)])
    verify([(150,900)],False,False)
    verify([(620,400)]*2,True,False)
    rng=random.Random(9)
    for _ in range(30):
        verify([(rng.uniform(50,220),rng.uniform(75,260)) for i in range(18)],expect=None)

if __name__=='__main__':
    test_proposals()

def test_diagonals():
    import math
    def part(i,angle):
        a=math.radians(angle)
        c,s=math.cos(a),math.sin(a)
        pts=[(x*c-y*s+17,x*s+y*c-9) for x,y in
             [(0,0),(1100,0),(1100,220),(0,220)]]
        xs,ys=zip(*pts)
        geom=SimpleNamespace(bounds=(min(xs),min(ys),max(xs),max(ys)),
                             convex_hull=SimpleNamespace(exterior=SimpleNamespace(coords=pts)))
        return dict(instanceId=str(i),geom=geom,allowRotate=True)
    for tilt in range(15,180,15):
        if tilt==90: continue
        parts=[part(i,tilt) for i in range(2)]
        kits=[dict(parts=parts)]
        assert not _pack_bounds(kits)
        poses=_pack_bounds(kits,diagonal=True)
        assert poses and len(poses)==2
        boxes=[]
        for pose in poses:
            assert pose['angle']%15==0 and pose['angle']%90!=0
            a=math.radians(pose['angle'])
            c,s=math.cos(a),math.sin(a)
            points=parts[int(pose['instanceId'])]['geom'].convex_hull.exterior.coords
            xs,ys=zip(*[(10*pose['xCm']+x*c-y*s,10*pose['yCm']+x*s+y*c) for x,y in points])
            assert min(min(xs),min(ys),1230-max(xs),580-max(ys))>=3.49999
            boxes.append((min(xs),min(ys),max(xs),max(ys)))
        x,y,r,b=boxes[0]
        u,v,q,t=boxes[1]
        assert max(x-q,y-t,u-r,v-b)>=3.49999
        for p in parts: p['allowRotate']=False
        assert not _pack_bounds(kits,diagonal=True)

if __name__=='__main__':
    test_diagonals()
