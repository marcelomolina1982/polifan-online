"""Insert one complete kit into an existing certified layout, for staging only.

Raster is a search aid. The original dense SVG validator certifies all pieces.
No order writes, no stock changes and no publication of private SVGs.
"""
import time
import cv2
import numpy as np
from shapely.affinity import rotate as shp_rotate

def _polygons(geom):
    if geom.geom_type=="Polygon": return [geom]
    if geom.geom_type=="MultiPolygon": return list(geom.geoms)
    return [p for p in getattr(geom,"geoms",[]) if p.geom_type=="Polygon"]

def _draw(out,geom,ox=0.0,oy=0.0):
    # Conservatively fill the exterior, including any inner holes.
    for poly in _polygons(geom):
        if poly.is_empty:continue
        xy=np.asarray(poly.exterior.coords,dtype=np.float64)
        pts=np.rint(xy-[ox,oy]).astype(np.int32)
        if len(pts)>=3:cv2.fillPoly(out,[pts],1)

# Keep the existing fast search as the default; the experimental mode
# samples the full turn, with diagonal angles early in the search.
_DIAGONAL_ANGLES=(0,90,45,135,15,30,60,75,105,120,150,165,180,270,225,315,195,210,240,255,285,300,330,345)

def _variants(part, diagonal=False):
    result=[]
    angles=(_DIAGONAL_ANGLES if diagonal else (0,90)) if part.get("allowRotate",True) else (0,)
    for angle in angles:
        geom=shp_rotate(part["geom"],angle,origin=(0,0))
        x0,y0,x1,y1=geom.bounds
        w,h=int(np.ceil(x1-x0))+2,int(np.ceil(y1-y0))+2
        if w<1 or h<1:continue
        mask=np.zeros((h,w),np.uint8)
        _draw(mask,geom,x0,y0)
        if mask.any():result.append((angle,x0,y0,mask))
    return result

def _positions(occupied,variant,gap_mm=3.0,count=12,spread=False):
    angle,x0,y0,mask=variant
    h,w=mask.shape
    H,W=occupied.shape
    if w>=W or h>=H:return []
    radius=max(4,int(np.ceil(gap_mm+1)))
    kernel=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*radius+1,2*radius+1))
    blocked=cv2.dilate(occupied,kernel)
    blocked[:radius,:]=1;blocked[-radius:,:]=1
    blocked[:,:radius]=1;blocked[:,-radius:]=1
    overlap=cv2.matchTemplate(blocked.astype(np.float32),
                              mask.astype(np.float32),cv2.TM_CCORR)
    ys,xs=np.nonzero(overlap<0.05)
    if len(xs)==0:return []
    picks=[];cells=set()
    if spread:
        # A single left-biased scan can consume every candidate. Give the
        # opposing corners and central pockets independent chances.
        directions=((3,1),(1,3),(-3,1),(-1,3),(3,-1),(1,-3),(-3,-1),(-1,-3))
        per_direction=max(1,count//len(directions))
        for wx,wy in directions:
            score=xs*wx+ys*wy
            top=np.argsort(score,kind="stable")[:min(len(xs),max(60,count*35))]
            accepted=0
            for idx in top:
                x,y=int(xs[idx]),int(ys[idx]);cell=(x//12,y//12)
                if cell in cells:continue
                cells.add(cell);picks.append((angle,x0,y0,mask,x,y))
                accepted+=1
                if len(picks)>=count:return picks
                if accepted>=per_direction:break
        # Deterministically sample the remaining valid positions across the plate.
        for idx in np.linspace(0,len(xs)-1,min(len(xs),count*16),dtype=int):
            x,y=int(xs[idx]),int(ys[idx]);cell=(x//12,y//12)
            if cell in cells:continue
            cells.add(cell);picks.append((angle,x0,y0,mask,x,y))
            if len(picks)>=count:break
        return picks
    for wx,wy in ((3,1),(1,3),(3,-1),(1,-3)):
        score=xs*wx+ys*wy
        top=np.argsort(score,kind="stable")[:min(len(xs),max(60,count*35))]
        for idx in top:
            x,y=int(xs[idx]),int(ys[idx]);cell=(x//12,y//12)
            if cell in cells:continue
            cells.add(cell);picks.append((angle,x0,y0,mask,x,y))
            if len(picks)>=count:return picks
    return picks

def _place(part,option):
    angle,x0,y0,_,x,y=option
    return {"instanceId":str(part["instanceId"]),"name":str(part["instanceId"]),
            "kitId":str(part["kitId"]),"xCm":(x-x0)/10.0,
            "yCm":(y-y0)/10.0,"angle":float(angle)}

def try_extend_one_complete_kit(kits,seed_placements,*,validate,
                                width_mm=1230,height_mm=580,wall_seconds=15.0,
                                gap_mm=3.0,diagonal=False):
    """Return (fully certified placements or None, reason)."""
    start=time.monotonic()
    if not isinstance(seed_placements,list) or len(seed_placements)<2:
        return None,"Falta una base certificada"
    if len(kits)>30:return None,"Demasiadas figuras para ensayo rápido"
    by_kit={str(k["kitId"]):{str(p["instanceId"]) for p in k["parts"]} for k in kits}
    ids=[str(p.get("instanceId") or "") for p in seed_placements]
    if not all(ids) or len(set(ids))!=len(ids):
        return None,"IDs duplicados o vacíos"
    fixed=set(ids)
    if any(0<len(v&fixed)<len(v) for v in by_kit.values()):
        return None,"Una figura base está incompleta"
    old=[k for k in kits if by_kit[str(k["kitId"])]<=fixed]
    missing=[k for k in kits if not by_kit[str(k["kitId"])]<=fixed]
    if len(missing)!=1 or len(missing[0]["parts"])!=2 or not old:
        return None,"Se requiere una figura nueva completa de dos piezas"
    expected=set()
    for k in old:expected.update(by_kit[str(k["kitId"])])
    if fixed!=expected:return None,"Hay piezas desconocidas en la placa base"
    checked,rows=validate(old,seed_placements)
    if not checked.get("ok") or len(rows)!=len(seed_placements) or \
       float(checked.get("minimumMeasuredGapMm") or 0)<gap_mm:
        return None,"La placa base no pasó la certificación exacta"
    W,H=int(round(width_mm)),int(round(height_mm))
    occupied=np.zeros((H,W),np.uint8)
    for _,g in rows:_draw(occupied,g)
    if not occupied.any():return None,"Base vacía"
    extras=missing[0]["parts"]
    if diagonal:
        # Reuse each piece's raster masks, rather than rotating the same
        # geometry again for every first-piece candidate.
        variants=[_variants(p,diagonal=True) for p in extras]
        for sequence in ((0,1),(1,0)):
            first,second=extras[sequence[0]],extras[sequence[1]]
            first_shapes,second_shapes=variants[sequence[0]],variants[sequence[1]]
            # One position per angle in the first round, then the other
            # positions. This prevents a single orientation monopolizing time.
            options=[]
            for shape in first_shapes:
                if time.monotonic()-start>=wall_seconds:
                    return None,"Se agotó la búsqueda diagonal sin certificar"
                positions=_positions(occupied,shape,gap_mm,count=8,spread=True)
                if positions:options.append(positions)
            for level in range(max((len(p) for p in options),default=0)):
                for positions in options:
                    if level>=len(positions):continue
                    if time.monotonic()-start>=wall_seconds:
                        return None,"Se agotó la búsqueda diagonal sin certificar"
                    pos1=positions[level]
                    angle,_,_,mask,x,y=pos1
                    candidate_occ=occupied.copy()
                    h,w=mask.shape
                    candidate_occ[y:y+h,x:x+w]|=mask
                    ordered=sorted(second_shapes,key=lambda shape: (min((shape[0]-angle)%360,(angle-shape[0])%360),_DIAGONAL_ANGLES.index(shape[0])))
                    for shape2 in ordered:
                        if time.monotonic()-start>=wall_seconds:
                            return None,"Se agotó la búsqueda diagonal sin certificar"
                        for pos2 in _positions(candidate_occ,shape2,gap_mm,count=4,spread=True):
                            if time.monotonic()-start>=wall_seconds:
                                return None,"Se agotó la búsqueda diagonal sin certificar"
                            combined=seed_placements+[_place(first,pos1),_place(second,pos2)]
                            cert,full_rows=validate(kits,combined)
                            if cert.get("ok") and len(full_rows)==len(combined) and float(cert.get("minimumMeasuredGapMm") or 0)>=gap_mm:
                                return combined,"Ambas piezas nuevas certificadas con búsqueda diagonal"
        return None,"No entraron ambas piezas con búsqueda diagonal"
    for sequence in ((0,1),(1,0)):
        first,second=extras[sequence[0]],extras[sequence[1]]
        for shape1 in _variants(first):
            if time.monotonic()-start>=wall_seconds:
                return None,"Se agotó la búsqueda rápida sin certificar"
            for pos1 in _positions(occupied,shape1,gap_mm,count=12):
                if time.monotonic()-start>=wall_seconds:
                    return None,"Se agotó la búsqueda rápida sin certificar"
                candidate_occ=occupied.copy()
                _,_,_,mask,x,y=pos1
                h,w=mask.shape
                candidate_occ[y:y+h,x:x+w]|=mask
                for shape2 in _variants(second):
                    for pos2 in _positions(candidate_occ,shape2,gap_mm,count=6):
                        if time.monotonic()-start>=wall_seconds:
                            return None,"Se agotó la búsqueda rápida sin certificar"
                        combined=seed_placements+[_place(first,pos1),_place(second,pos2)]
                        cert,full_rows=validate(kits,combined)
                        if cert.get("ok") and len(full_rows)==len(combined) and \
                           float(cert.get("minimumMeasuredGapMm") or 0)>=gap_mm:
                            return combined,"Ambas piezas nuevas certificadas"
    return None,"No entraron ambas piezas sin mover las figuras previas"
