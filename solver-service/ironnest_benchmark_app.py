import time, uuid, threading, multiprocessing, queue
from shapely.geometry import Polygon
from flask import jsonify, request, Response, redirect, url_for
import ironnest
import benchmark_routes as br

app=br.app
_JOBS={}
_JOB_LOCK=threading.Lock()
_SOLVE_SEMAPHORE=threading.BoundedSemaphore(1)

# IronNest budget is a SAMPLE budget, not seconds.  The previous benchmark used
# the most expensive production-quality knobs at once (24 rotations, budget 900,
# 8 restarts, separation_effort=max).  On the free lab CPU that can explode the
# amount of exact-NFP work.  This benchmark intentionally starts bounded and fast.
IRON_ROTATIONS=[0.0,90.0,180.0,270.0]
IRON_EXTRA_ROTATIONS=IRON_ROTATIONS
IRON_EXTRA_ROTATION_ITEMS=()
IRON_BUDGET=24
IRON_RESTARTS=1
IRON_SEPARATION_EFFORT='fast'
IRON_STRATEGY='sampling'
IRON_SIMPLIFY_MM=0.6
IRON_SOLVE_TIMEOUT_SECONDS=150
IRON_STATUS_GRACE_SECONDS=20
IRON_QUEUE_TIMEOUT_SECONDS=240
# Compact mode on the free CPU uses two bounded attempts, not one heavy NFP.
IRON_COMPACT_SETTINGS={'strategy':'sampling','budget':24,'restarts':1,'separation_effort':'fast'}
IRON_COMPACT_DIAGONAL_SETTINGS={**IRON_COMPACT_SETTINGS,'selective_diagonal_limit':2,'solver_gap_mm':3.5}
IRON_SELECTIVE_DIAGONALS=[30.0,60.0,120.0,150.0]
# Search with the real production clearance. Simplification is only a search
# approximation; the exact original parser geometry below remains the authority
# and rejects every layout whose measured gap is below the 3 mm hard minimum.
IRON_SOLVER_GAP_MM=br.GAP_MM+1.5
# Simplify ONLY THE SEARCH proxy for complex batches on the free CPU.
# Exact SVG geometry (detailed=True) remains untouched and is certified
# against the same >=3mm hard limit before returning any placement.
IRON_LARGE_BATCH_THRESHOLD=28
IRON_LARGE_BATCH_SIMPLIFY_MM=1.5

def _search_simplification_mm(piece_count):
    return max(IRON_SIMPLIFY_MM,IRON_LARGE_BATCH_SIMPLIFY_MM) if piece_count>=IRON_LARGE_BATCH_THRESHOLD else IRON_SIMPLIFY_MM

def _outline(geom,search_simplify_mm=None):
    if geom.geom_type=='MultiPolygon': geom=max(geom.geoms,key=lambda g:g.area)
    tolerance=IRON_SIMPLIFY_MM if search_simplify_mm is None else float(search_simplify_mm)
    geom=geom.simplify(tolerance,preserve_topology=True)
    pts=[(float(x),float(y)) for x,y in list(geom.exterior.coords)[:-1]]
    if len(pts)<3: raise ValueError('Silueta con menos de 3 vertices')
    return pts

def _solve_process(items, container, rotation_sets, result_queue, settings, seed, column_weight):
    try:
        result_queue.put(('ok', ironnest.nest(
            items, qty=[1]*len(items), container=container, holes=[],
            min_sep=max(br.ABSOLUTE_MIN_GAP_MM,min(IRON_SOLVER_GAP_MM,float(settings.get('solver_gap_mm',IRON_SOLVER_GAP_MM)))), rotations=rotation_sets, seed=seed,
            budget=settings['budget'], strategy=settings['strategy'], column_weight=column_weight,
            restarts=settings['restarts'], separation_effort=settings['separation_effort'])))
    except Exception as exc:
        result_queue.put(('error', repr(exc)))

def _select_ironnest_diagonal_indices(kits, limit=2):
    """Choose a few likely high-value rotated outlines without changing normal mode.

    An irregular near-square may waste more envelope space than an elongated
    rectangle. Rank by unused bounding-box area plus mild aspect-ratio benefit.
    Original vector geometry is still the only source for final certification.
    """
    ranked=[]
    index=0
    for kit in kits:
        for part in (kit.get('parts') or []):
            if part.get('allowRotate',True):
                geom=part['geom']
                x0,y0,x1,y1=geom.bounds
                w=max(.001,x1-x0); h=max(.001,y1-y0)
                bbox=w*h
                # IronNest packs exterior contours (holes=[]), so an inner
                # cutout must not be mistaken for free *external* envelope
                # space. Use filled exteriors to rank rotation opportunities.
                if geom.geom_type=='Polygon':
                    outer_area=float(Polygon(geom.exterior).area)
                elif geom.geom_type=='MultiPolygon':
                    outer_area=sum(float(Polygon(g.exterior).area) for g in geom.geoms)
                else:
                    outer_area=float(geom.area)
                unused=max(0.0,min(1.0,1.0-outer_area/bbox))
                aspect=max(w,h)/min(w,h)
                opportunity=unused+0.20*min(2.0,max(0.0,aspect-1.0))
                if opportunity>=0.09:
                    ranked.append((-opportunity,index))
            index+=1
    return [index for _,index in sorted(ranked)[:max(0,min(2,int(limit)))]]


def _run_ironnest(kits,job_id=None,settings=None,seed=1777,timeout_seconds=None,column_weight=3):
    settings=settings or {'strategy':IRON_STRATEGY,'budget':IRON_BUDGET,
                          'restarts':IRON_RESTARTS,'separation_effort':IRON_SEPARATION_EFFORT}
    items=[]; ids=[]; rotation_sets=[]
    expected_parts=sum(len(k.get('parts') or []) for k in kits)
    search_simplify_mm=_search_simplification_mm(expected_parts)
    for k in kits:
        for p in (k.get('parts') or []):
            items.append(_outline(p['geom'],search_simplify_mm))
            ids.append(str(p.get('instanceId')))
            i=len(items)-1
            rotation_sets.append([0.0] if p.get('allowRotate') is False else (IRON_EXTRA_ROTATIONS if i in IRON_EXTRA_ROTATION_ITEMS else IRON_ROTATIONS))
    # Limit diagonal NFP calculations to two candidates with the highest
    # potential savings from irregular or elongated outlines. In particular,
    # near-square but concave polifan shapes must not be ignored.
    diagonal_ids=_select_ironnest_diagonal_indices(
        kits,settings.get('selective_diagonal_limit',0))
    for index in diagonal_ids:
        rotation_sets[index]=IRON_ROTATIONS+IRON_SELECTIVE_DIAGONALS
    inset=search_simplify_mm+0.1
    container=[(inset,inset),(br.PLATE_WIDTH_MM-inset,inset),(br.PLATE_WIDTH_MM-inset,br.PLATE_HEIGHT_MM-inset),(inset,br.PLATE_HEIGHT_MM-inset)]
    vertex_count=sum(len(x) for x in items)
    print(f"IRON_START job={job_id} items={len(items)} vertices={vertex_count} strategy={settings['strategy']} rotations={len(IRON_ROTATIONS)} selective_diagonals={len(diagonal_ids)} budget={settings['budget']} restarts={settings['restarts']} effort={settings['separation_effort']} simplify={search_simplify_mm} solver_gap={max(br.ABSOLUTE_MIN_GAP_MM,min(IRON_SOLVER_GAP_MM,float(settings.get('solver_gap_mm',IRON_SOLVER_GAP_MM))))}",flush=True)
    started=time.time()
    ctx=multiprocessing.get_context('spawn')
    result_queue=ctx.Queue(maxsize=1)
    process=ctx.Process(target=_solve_process,args=(items,container,rotation_sets,result_queue,settings,seed,column_weight))
    try:
        process.start()
        solve_timeout=timeout_seconds or IRON_SOLVE_TIMEOUT_SECONDS
        process.join(solve_timeout)
        if process.is_alive():
            process.terminate()
            process.join(5)
            if process.is_alive():
                process.kill()
                process.join(5)
            raise TimeoutError(f'IronNest supero {solve_timeout} segundos')
        try: state,payload=result_queue.get(timeout=2)
        except queue.Empty: raise RuntimeError(f'IronNest termino sin resultado (exit={process.exitcode})')
    finally:
        try:
            result_queue.close()
            result_queue.cancel_join_thread()
        except Exception:
            pass
        if process.is_alive():
            process.kill()
            process.join(2)
    if state=='error': raise RuntimeError(payload)
    placements,unplaced=payload
    elapsed=round(time.time()-started,2)
    print(f'IRON_END job={job_id} elapsed={elapsed} placements={len(placements)} unplaced={len(unplaced)}',flush=True)
    out=[]
    for item_idx,x,y,angle in placements:
        idx=int(item_idx)
        out.append({'instanceId':ids[idx],'name':ids[idx],'xCm':float(x)/10.,'yCm':float(y)/10.,'angle':float(angle)})
    return out,[int(x) for x in unplaced],elapsed,len(items),vertex_count

def _execute(svg_text,job_id=None):
    kits,parser=br._extract_piece_kits(svg_text)
    if not kits:return {'ok':False,'error':'No se detectaron siluetas cerradas utilizables'},422
    trace=uuid.uuid4().hex[:12]
    try:
        placements,unplaced,elapsed,item_count,vertex_count=_run_ironnest(kits,job_id)
    except Exception as exc:
        print(f'IRON_ERROR job={job_id} error={exc!r}',flush=True)
        return {'ok':False,'engine':'IronNest hard-bound','traceId':trace,'pieceCount':len(kits),'parser':parser,'error':str(exc)},422
    validation_kits=kits
    validation_detail='parser'
    if parser=='historical-connected-components':
        expanded=br._expand_uses(svg_text) if '<use' in svg_text else svg_text
        validation_kits=br._extract_legacy_kits(expanded,br.ET.fromstring(expanded),solver_tolerance_mm=.02,max_vertices=5000,curve_step_mm=1.0)
        validation_detail='historical-connected-components-dense-curves-1mm'
        if len(validation_kits)!=len(kits):
            return {'ok':False,'parser':parser,'pieceCount':len(kits),'validationPieceCount':len(validation_kits),'error':'El parser de alta precision detecto otra cantidad de piezas'},422
        for original,detailed in zip(kits,validation_kits):
            a=original['parts'][0]; b=detailed['parts'][0]
            if abs(a['trimXmm']-b['trimXmm'])>1 or abs(a['trimYmm']-b['trimYmm'])>1:
                return {'ok':False,'parser':parser,'error':'No se pudo emparejar una pieza con su contorno de alta precision'},422
    validation,rows=br._validate_layout(validation_kits,placements)
    strict_outside=[]
    for placement,geom in rows:
        x0,y0,x1,y1=geom.bounds
        if x0 < -0.001 or y0 < -0.001 or x1 > br.PLATE_WIDTH_MM+0.001 or y1 > br.PLATE_HEIGHT_MM+0.001:
            strict_outside.append(str(placement.get('instanceId')))
    if strict_outside:
        validation['ok']=False
        validation['strictOutsidePlate']=strict_outside
    validation['geometryDetail']=validation_detail
    # Parser kits are the business pieces used by the validator.  itemCount is
    # also returned explicitly so a kit/part cardinality mismatch cannot hide.
    all_placed=(len(placements)==item_count and not unplaced)
    valid=bool(all_placed and validation.get('ok'))
    preview=None
    if rows:
        br._BENCH_RESULTS[trace]=br._svg_preview(rows)
        preview=f'/benchmark-result/{trace}.svg'
    return {
      'ok':valid,'engine':'IronNest hard-bound sampling','traceId':trace,'parser':parser,
      'pieceCount':len(kits),'itemCount':item_count,'vertexCount':vertex_count,
      'validationVertexCount':sum(len(p['geom'].exterior.coords)-1 for k in validation_kits for p in k['parts']),
      'placedCount':len(placements),'unplacedCount':len(unplaced),'unplacedItemIndexes':unplaced,
      'workspaceMm':[br.PLATE_WIDTH_MM,br.PLATE_HEIGHT_MM],'gapMm':br.GAP_MM,
      'elapsedSeconds':elapsed,'layoutValidation':validation,
      'placements':placements if valid else [],'previewSvgUrl':preview,
      'settings':{'strategy':IRON_STRATEGY,'budget':IRON_BUDGET,'rotations':IRON_ROTATIONS,'extraRotationItems':IRON_EXTRA_ROTATION_ITEMS,'extraRotations':IRON_EXTRA_ROTATIONS,'restarts':IRON_RESTARTS,'separationEffort':IRON_SEPARATION_EFFORT,'simplifyMm':IRON_SIMPLIFY_MM,'solverGapMm':IRON_SOLVER_GAP_MM,'timeoutSeconds':IRON_SOLVE_TIMEOUT_SECONDS},
      'error':None if valid else 'IronNest no logro colocar y validar todas las piezas dentro del limite duro'
    },200 if valid else 422

def _worker(job_id,svg_text):
    with _SOLVE_SEMAPHORE:
        with _JOB_LOCK:_JOBS[job_id]={'state':'running','startedAt':time.time()}
        print(f'IRON_UPLOAD_RECEIVED job={job_id} bytes={len(svg_text.encode("utf-8"))}',flush=True)
        try:
            result,status=_execute(svg_text,job_id)
            with _JOB_LOCK:_JOBS[job_id]={'state':'done','httpStatus':status,'result':result,'finishedAt':time.time()}
        except Exception as exc:
            print(f'IRON_WORKER_ERROR job={job_id} error={exc!r}',flush=True)
            with _JOB_LOCK:_JOBS[job_id]={'state':'failed','httpStatus':500,'result':{'ok':False,'error':str(exc)},'finishedAt':time.time()}

@app.get('/ironnest-health',endpoint='ironnest_health')
def ironnest_health():
    return jsonify(ok=True,engine='IronNest hard-bound',strategy=IRON_STRATEGY,workspaceMm=[1230,580],gapMm=br.ABSOLUTE_MIN_GAP_MM,budget=IRON_BUDGET,rotations=IRON_ROTATIONS,restarts=IRON_RESTARTS,separationEffort=IRON_SEPARATION_EFFORT,solverGapMm=IRON_SOLVER_GAP_MM,timeoutSeconds=IRON_SOLVE_TIMEOUT_SECONDS)

@app.route('/upload-ironnest',methods=['GET','POST'],endpoint='ironnest_upload')
def ironnest_upload():
    if request.method=='GET':
        html='''<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>IronNest bounded</title></head><body style="margin:0;background:#fff;color:#111;font-family:Arial,sans-serif"><main style="max-width:650px;margin:auto;padding:24px 18px"><h1>Prueba IronNest</h1><p>Placa 1230 × 580 mm · separación 2,5 mm.</p><form method="POST" action="/upload-ironnest" enctype="multipart/form-data"><div style="border:2px solid #222;border-radius:12px;padding:16px;background:#f3f3f3"><label for="svgfile" style="display:block;font-weight:bold;font-size:17px;margin-bottom:10px">1. Seleccioná pedido 08-08-2.svg</label><input id="svgfile" name="file" type="file" required style="display:block;width:100%;font-size:16px;background:#fff;border:1px solid #777;padding:12px;box-sizing:border-box"></div><button type="submit" style="margin-top:16px;width:100%;padding:18px;background:#111;color:#fff;border:0;border-radius:10px;font-size:18px;font-weight:bold">2. SUBIR Y PROBAR MOTOR</button></form><p style="margin-top:18px;font-size:13px;color:#666">Versión BOUNDED v8 · búsqueda medida. La subida termina inmediatamente y el cálculo continúa separado.</p></main></body></html>'''
        return Response(html,200,content_type='text/html; charset=utf-8',headers={'Cache-Control':'no-store, no-cache, must-revalidate, max-age=0','Pragma':'no-cache'})
    up=request.files.get('file')
    if not up:return jsonify(ok=False,error='Falta archivo SVG'),400
    try:
        data=up.read()
        if not data:return jsonify(ok=False,error='El archivo esta vacio'),422
        text=data.decode('utf-8-sig')
        if '<svg' not in text.lower():return jsonify(ok=False,error='El archivo seleccionado no contiene un SVG valido'),422
    except Exception as exc:return jsonify(ok=False,error=f'No se pudo leer el SVG: {exc}'),422
    job_id=uuid.uuid4().hex[:12]
    with _JOB_LOCK:_JOBS[job_id]={'state':'queued','createdAt':time.time()}
    threading.Thread(target=_worker,args=(job_id,text),daemon=True).start()
    return redirect(url_for('ironnest_job_page',job_id=job_id),code=303)

@app.get('/ironnest-job/<job_id>',endpoint='ironnest_job_page')
def ironnest_job_page(job_id):
    with _JOB_LOCK:job=_JOBS.get(job_id)
    if not job:return Response('<h2>Trabajo no encontrado.</h2>',404,content_type='text/html; charset=utf-8')
    html=f'''<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="5"><title>IronNest {job_id}</title></head><body style="font-family:Arial,sans-serif;padding:24px;max-width:700px;margin:auto"><h1>Archivo recibido ✓</h1><p>Trabajo: <b>{job_id}</b></p><p>Estado actual: <b>{job.get('state')}</b></p><p>Esta página se actualiza sola cada 5 segundos.</p><p><a href="/ironnest-result/{job_id}">Ver estado/resultados</a></p></body></html>'''
    return Response(html,200,content_type='text/html; charset=utf-8',headers={'Cache-Control':'no-store'})

@app.get('/ironnest-result/<job_id>',endpoint='ironnest_job_result')
def ironnest_job_result(job_id):
    with _JOB_LOCK:job=_JOBS.get(job_id)
    if not job:return jsonify(ok=False,error='Trabajo no encontrado'),404
    if job.get('state') not in ('done','failed'):return jsonify(ok=True,jobId=job_id,state=job.get('state')),202
    return jsonify(job),200

def _industrial_kits(payload, detailed=False):
    incoming=payload.get('kits')
    if not isinstance(incoming,list) or not incoming or len(incoming)>60:
        raise ValueError('Se requieren entre 1 y 60 kits')
    kits=[]; seen=set(); count=0
    for n,raw_kit in enumerate(incoming):
        if not isinstance(raw_kit,dict): raise ValueError('Kit invalido')
        kit_id=str(raw_kit.get('kitId') or f'kit_{n+1}')
        raw_parts=raw_kit.get('parts')
        if not isinstance(raw_parts,list) or not raw_parts: raise ValueError(f'Kit {kit_id} sin piezas')
        parts=[]
        for m,raw in enumerate(raw_parts):
            if not isinstance(raw,dict): raise ValueError('Pieza invalida')
            instance_id=str(raw.get('instanceId') or f'{kit_id}_p{m+1}')
            if instance_id in seen: raise ValueError(f'instanceId repetido: {instance_id}')
            seen.add(instance_id)
            svg_text=raw.get('svgText')
            if not isinstance(svg_text,str) or '<svg' not in svg_text.lower() or len(svg_text)>500000:
                raise ValueError(f'SVG invalido en {instance_id}')
            width_cm=float(raw.get('sourceWidthCm') or raw.get('widthCm') or 0)
            height_cm=float(raw.get('sourceHeightCm') or raw.get('heightCm') or 0)
            if not (0<width_cm<=123 and 0<height_cm<=123) or min(width_cm,height_cm)>58:
                raise ValueError(f'Medidas fisicas invalidas en {instance_id}')
            # Una pieza puede superar 58 cm en su orientación guardada y aun ser válida
            # si entra al rotarla 90°. La placa es 123 x 58 cm y IronNest ya prueba rotaciones.
            geom,trim_x,trim_y=br.core.svg_to_geometry(
                svg_text,width_cm,height_cm,
                solver_tolerance_mm=.02 if detailed else .18,
                max_vertices=5000 if detailed else 1200,
                curve_step_mm=1.0 if detailed else 2.0)
            if geom.is_empty or geom.area<=0: raise ValueError(f'Contorno vacio en {instance_id}')
            bx0,by0,bx1,by1=geom.bounds
            parts.append({'instanceId':instance_id,'kitId':kit_id,'name':str(raw.get('name') or instance_id),
                          'geom':geom,'trimXmm':trim_x,'trimYmm':trim_y,
                          'allowRotate':raw.get('allowRotate') is not False,
                          'area':float(geom.area),'envelope':max(1.0,(bx1-bx0)*(by1-by0))})
            count+=1
            if count>60: raise ValueError('El laboratorio admite como maximo 60 piezas por intento')
        kits.append({'kitId':kit_id,'figure':str(raw_kit.get('figure') or kit_id),'priority':n,'parts':parts})
    return kits


def _fastpack_rectangles(kits):
    """Conservative shelf packing; exact original geometry is certified afterward."""
    from shapely.affinity import rotate as rotate_geom
    pieces=[p for kit in kits for p in kit['parts']]
    gap=br.GAP_MM+0.5
    options=[]
    for p in pieces:
        variants=[]
        for angle in ([0,90] if p.get('allowRotate',True) else [0]):
            g=rotate_geom(p['geom'],angle,origin=(0,0))
            x0,y0,x1,y1=g.bounds
            variants.append((angle,x0,y0,x1-x0,y1-y0))
        options.append((p,variants))
    # Large parts first, keeping each complete kit in the batch.
    options.sort(key=lambda item:-max(v[2]*v[3] for v in item[1]))
    for prefer_rotated in (False,True):
        shelves=[]
        placements=[]
        valid=True
        for p,variants in options:
            choices=[]
            for angle,x0,y0,w,h in variants:
                for i,(sy,sh,sx) in enumerate(shelves):
                    if h<=sh+1e-7 and sx+w<=br.PLATE_WIDTH_MM-gap:
                        choices.append((sy+sh, sx+w, int(angle==90)!=int(prefer_rotated), i,angle,x0,y0,w,h))
                next_y=max((sy+sh+gap for sy,sh,sx in shelves),default=gap)
                if next_y+h<=br.PLATE_HEIGHT_MM-gap and w<=br.PLATE_WIDTH_MM-2*gap:
                    choices.append((next_y+h,w,int(angle==90)!=int(prefer_rotated),len(shelves),angle,x0,y0,w,h))
            if not choices:
                valid=False
                break
            _,_,_,i,angle,x0,y0,w,h=min(choices)
            if i==len(shelves):
                sy=max((y+height+gap for y,height,sx in shelves),default=gap)
                shelves.append((sy,h,gap))
            sy,sh,sx=shelves[i]
            placements.append({'instanceId':str(p['instanceId']),'name':str(p['instanceId']),
                               'xCm':(sx-x0)/10,'yCm':(sy-y0)/10,'angle':angle})
            shelves[i]=(sy,sh,sx+w+gap)
        if valid:
            return placements
    return None

def _raster_pack_outlines(kits,*,max_attempts=9,wall_seconds=18.0,seed=20261201,accept=None):
    """Bounded 1mm external-silhouette candidate; NEVER a cutting certificate.

    A rearrangement of all pieces may succeed even when filling the gaps of
    an existing plate fails. Every candidate is subsequently checked against
    the original, dense SVG geometry by the unchanged industrial certifier.
    """
    import cv2
    import numpy as np
    import random
    from shapely.affinity import rotate as rotate_geom
    started=time.monotonic()
    parts=[p for kit in kits for p in (kit.get('parts') or [])]
    if not parts or len(parts)>36 or max_attempts<=0:return None
    W=int(round(br.PLATE_WIDTH_MM));H=int(round(br.PLATE_HEIGHT_MM))
    if W>1600 or H>900:return None
    # The raster is search-only: start conservatively, then allow tighter
    # attempts. Every full candidate is checked against exact dense SVG.
    # Invalid tight candidates are never accepted or returned.
    variants={};areas=[]
    for i,p in enumerate(parts):
        choices=[]
        for angle in ([0,90] if p.get('allowRotate',True) else [0]):
            shape=rotate_geom(p['geom'],angle,origin=(0,0))
            x0,y0,x1,y1=shape.bounds
            w=int(np.ceil(x1-x0))+1;h=int(np.ceil(y1-y0))+1
            if w<1 or h<1 or w>W or h>H:continue
            m=np.zeros((h,w),np.uint8)
            polygons=list(shape.geoms) if shape.geom_type=='MultiPolygon' else [shape]
            for polygon in polygons:
                if polygon.is_empty or not hasattr(polygon,'exterior'):continue
                coords=np.asarray(polygon.exterior.coords,dtype=np.float64)
                pts=np.rint(coords-np.array([x0,y0])).astype(np.int32)
                if len(pts)>=3:cv2.fillPoly(m,[pts],1)
            if m.any():choices.append((angle,x0,y0,m))
        if not choices:return None
        variants[i]=choices;areas.append(int(choices[0][3].sum()))
    rng=random.Random(seed)
    for trial in range(max_attempts):
        if time.monotonic()-started>wall_seconds:break
        order=list(range(len(parts)));rng.shuffle(order)
        alpha=(0.0,0.15,0.4,0.7)[trial%4]
        weight={i:-(areas[i]**(1-alpha)*(max(variants[i][0][3].shape)**2)**alpha)*(0.70+0.6*rng.random()) for i in order}
        order.sort(key=lambda i:weight[i])
        margin=5 if trial<max_attempts//3 else 4 if trial<2*max_attempts//3 else 3
        kernel=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*margin+1,2*margin+1))
        occupied=np.zeros((H,W),np.uint8);placed={};rightmost=0
        for idx in order:
            if time.monotonic()-started>wall_seconds:break
            blocked=cv2.dilate(occupied,kernel)
            blocked[:margin,:]=1;blocked[-margin:,:]=1
            blocked[:,:margin]=1;blocked[:,-margin:]=1
            options=[]
            for angle,x0,y0,mask in variants[idx]:
                h,w=mask.shape
                if h>H or w>W:continue
                corr=cv2.matchTemplate(blocked.astype(np.float32),mask.astype(np.float32),cv2.TM_CCORR)
                y,x=np.where(corr<0.1)
                if not len(x):continue
                if trial%3==0:costs=np.maximum(rightmost,x+w)*500+y
                elif trial%3==1:costs=x*1000+y
                else:costs=x*270+y*100
                j=int(np.argmin(costs))
                options.append((int(costs[j]),int(x[j]),int(y[j]),angle,x0,y0,mask))
            if not options:break
            _,x,y,angle,x0,y0,mask=min(options,key=lambda row:row[0])
            h,w=mask.shape
            occupied[y:y+h,x:x+w]|=mask
            rightmost=max(rightmost,x+w)
            p=parts[idx]
            placed[idx]={'instanceId':str(p['instanceId']),'name':str(p['instanceId']),
                         'xCm':(x-x0)/10.0,'yCm':(y-y0)/10.0,'angle':angle}
        if len(placed)==len(parts):
            candidate=[placed[i] for i in range(len(parts))]
            if accept is None or accept(candidate):
                return candidate
            print(f'IRON_RASTER_CANDIDATE_REJECT trial={trial+1} margin={margin}',flush=True)
    return None


def _compact_retry_settings(has_certified_incumbent):
    """Prefer the proven 4.5mm diagonal search if a full kit is already safe.

    Loosen *search* clearance to 3.5mm only as a rescue if every previous
    candidate failed. Exact SVG validation still enforces the 3mm minimum.
    """
    if has_certified_incumbent:
        return {**IRON_COMPACT_DIAGONAL_SETTINGS,'solver_gap_mm':IRON_SOLVER_GAP_MM}
    return IRON_COMPACT_DIAGONAL_SETTINGS


def _execute_industrial(payload,job_id):
    # Only the explicit comparison flag activates the isolated experiment.
    if payload.get('compareGrowthOnly') is True:
        try:
            from ironnest_compare import compare_growth
            from math import isfinite
            raw=payload.get('kits') or []
            if not 2<=len(raw)<=30:
                raise ValueError('Comparador: se requieren entre 2 y 30 kits')
            dense=_industrial_kits(payload,detailed=True)
            for parsed,original in zip(dense,raw):
                priority=original.get('priority')
                if isinstance(priority,bool) or priority is None or not isfinite(float(priority)):
                    raise ValueError('Comparador: prioridad numérica explícita requerida')
                if not original.get('figure') or not original.get('kitId'):
                    raise ValueError('Comparador: modelo e identificador requeridos')
                parsed['priority']=float(priority)
            if payload.get('progressiveSearch') is True:
                from ironnest_progressive import progressive_growth
                result=progressive_growth(dense,payload.get('incumbentPlacements'),
                    validate=br._validate_layout,width_mm=br.PLATE_WIDTH_MM,
                    height_mm=br.PLATE_HEIGHT_MM,gap_mm=br.ABSOLUTE_MIN_GAP_MM,
                    target=payload.get('targetComplete',20),wall_seconds=payload.get('budgetSeconds',60),
                    diagonal=payload.get('diagonalSearch') is not False,
                    sector=payload.get('sectorSearch') is not False,
                    retries=payload.get('retryProfiles') is True,
                    repack=_raster_pack_outlines if payload.get('fullRepackSearch') is True else None)
            else:
                result=compare_growth(dense,payload.get('incumbentPlacements'),
                    validate=br._validate_layout,width_mm=br.PLATE_WIDTH_MM,
                    height_mm=br.PLATE_HEIGHT_MM,gap_mm=br.ABSOLUTE_MIN_GAP_MM,
                    diagonal=payload.get('diagonalSearch') is True,
                    sector=payload.get('sectorSearch') is True,
                    balanced=payload.get('balancedSelection') is True)
            print(f'IRON_GROWTH_COMPARE job={job_id} baseline={result["baseline"]["kitCount"]} best={result["best"]["kitCount"]}',flush=True)
            return result,200
        except (ValueError,TypeError,KeyError) as exc:
            return {'ok':False,'benchmarkOnly':True,'error':str(exc)},422
    kits=_industrial_kits(payload)
    mode=str(payload.get('optimizationMode') or 'fast')
    if mode not in ('fast','compact'):
        return {'ok':False,'error':'Modo de optimizacion no admitido'},422
    settings=IRON_COMPACT_SETTINGS if mode=='compact' else None
    # Primera pasada rápida. Si queda sólo una figura incompleta (típicamente
    # 18/20 piezas), no declaramos fracaso: hacemos una reparación determinística
    # con semillas y sesgos distintos para obligar a IronNest a reacomodar TODO
    # el lote, no sólo intentar insertar las dos piezas faltantes al final.
    # First try conservative shelf packing; certify the original detailed SVG.
    # In a staging-only extension request, verify the existing 10-kit plate
    # independently, then add BOTH components of one further figure.
    # Never launch another whole-plate NFP search for this bounded experiment.
    incremental=payload.get('incrementalOnly') is True
    if incremental:
        try:
            from ironnest_incremental import try_extend_one_complete_kit
            seed=payload.get('incumbentPlacements')
            dense_kits=_industrial_kits(payload,detailed=True)
            fast_placements,incremental_reason=try_extend_one_complete_kit(
                dense_kits,seed,validate=br._validate_layout,
                width_mm=br.PLATE_WIDTH_MM,height_mm=br.PLATE_HEIGHT_MM,
                gap_mm=br.ABSOLUTE_MIN_GAP_MM,wall_seconds=16.0)
            if fast_placements is None:
                print(f'IRON_INCREMENTAL_REJECT job={job_id} reason={incremental_reason}',flush=True)
                return {'ok':False,'error':f'No se encontraron ambas piezas adicionales: {incremental_reason}',
                        'incrementalOnly':True,'pieceCount':sum(len(k['parts']) for k in kits)},422
            print(f'IRON_INCREMENTAL_CERTIFIED job={job_id} pieces={len(fast_placements)}',flush=True)
        except Exception as exc:
            print(f'IRON_INCREMENTAL_ERROR job={job_id} error={type(exc).__name__}',flush=True)
            return {'ok':False,'error':'No se pudo validar la extensión incremental',
                    'incrementalOnly':True},422
    else:
        fast_placements=_fastpack_rectangles(kits)
    fast_score=None
    if fast_placements:
        detailed_fast=_industrial_kits(payload,detailed=True)
        fast_validation,fast_rows=br._validate_layout(detailed_fast,fast_placements)
        if fast_validation.get('ok'):
            min_x=min(g.bounds[0] for _,g in fast_rows)
            max_x=max(g.bounds[2] for _,g in fast_rows)
            min_y=min(g.bounds[1] for _,g in fast_rows)
            max_y=max(g.bounds[3] for _,g in fast_rows)
            fast_score=(max_x-min_x,max_y-min_y,0)
            print(f'IRON_FASTPACK_CERTIFIED job={job_id} parts={len(fast_placements)}',flush=True)
        else:
            print(f'IRON_FASTPACK_REJECT job={job_id}',flush=True)
            fast_placements=None
    # Opt-in full-silhouette rearrangement: useful for mixed large and small
    # polifan figures where a shelf pack fails. Never change the fast default.
    # A raster candidate is worthless until exact SVG validation accepts it.
    if not incremental and mode=='compact' and sum(len(k['parts']) for k in kits)<=36:
        try:
            detailed_raster=_industrial_kits(payload,detailed=True)
            def accept_raster(candidate):
                cert,rows=br._validate_layout(detailed_raster,candidate)
                gap=float(cert.get('minimumMeasuredGapMm') or 0)
                return bool(cert.get('ok') and gap>=br.ABSOLUTE_MIN_GAP_MM and len(rows)==len(candidate))
            raster_placements=_raster_pack_outlines(kits,accept=accept_raster)
            if raster_placements:
                raster_cert,raster_rows=br._validate_layout(detailed_raster,raster_placements)
                gap=float(raster_cert.get('minimumMeasuredGapMm') or 0)
                if raster_cert.get('ok') and gap>=br.ABSOLUTE_MIN_GAP_MM and len(raster_rows)==len(raster_placements):
                    minx=min(g.bounds[0] for _,g in raster_rows)
                    maxx=max(g.bounds[2] for _,g in raster_rows)
                    miny=min(g.bounds[1] for _,g in raster_rows)
                    maxy=max(g.bounds[3] for _,g in raster_rows)
                    score=(maxx-minx,maxy-miny,0)
                    if fast_score is None or score<fast_score:
                        fast_score=score;fast_placements=raster_placements
                    print(f'IRON_RASTER_CERTIFIED job={job_id} pieces={len(raster_placements)} gap={gap:.3f}',flush=True)
                else:
                    print(f'IRON_RASTER_REJECT job={job_id} gap={gap:.3f}',flush=True)
        except Exception as exc:
            print(f'IRON_RASTER_UNAVAILABLE job={job_id} error={type(exc).__name__}',flush=True)
    # In compact mode preserve an exact certified quick layout while searching
    # for a narrower candidate, without starting more than two bounded searches.
    if incremental:
        attempts=[]
    elif mode=='fast':
        attempts=[] if fast_placements else [(1777,3,None),(2713,2,IRON_COMPACT_SETTINGS)]
    else:
        attempts=[(1777,3,IRON_COMPACT_SETTINGS),(2713,2,IRON_COMPACT_DIAGONAL_SETTINGS)]
    best=(fast_score,fast_placements,[],0,len(fast_placements),0) if fast_placements else None
    last_exc=None; first_unplaced=None; missing_ids=[]
    detailed_try=None
    attempt_no=0
    # All retries share one hard deadline. Previously each retry could consume
    # another 150 seconds and the watchdog discarded the whole job.
    solve_deadline=time.monotonic()+IRON_SOLVE_TIMEOUT_SECONDS-10
    while attempts:
        remaining=solve_deadline-time.monotonic()
        if remaining<8:
            print(f'IRON_RETRY_BUDGET_EXHAUSTED job={job_id} attempts={attempt_no}',flush=True)
            break
        seed,column_weight,attempt_settings=attempts.pop(0)
        attempt_no+=1
        if mode=='compact' and attempt_no==2:
            attempt_settings=_compact_retry_settings(best is not None)
        try:
            p,u,e,n,v=_run_ironnest(kits,f'{job_id}-a{attempt_no}',attempt_settings,seed=seed,column_weight=column_weight,timeout_seconds=min(remaining,65 if mode=='fast' else 60))
            if u or len(p)!=n:
                if first_unplaced is None: first_unplaced=len(u)
                if not missing_ids:
                    part_ids=[str(part.get('instanceId')) for kit in kits for part in kit.get('parts', [])]
                    missing_ids=[part_ids[int(x)] for x in u if 0 <= int(x) < len(part_ids)]
                # Reparación sólo para lotes base chicos: mantiene acotado el
                # tiempo y ataca exactamente el caso 18/20 observado en producción.
                if attempt_no==1 and mode!='fast' and len(attempts)<1 and n<=20 and 0<len(u)<=4:
                    # One bounded repair instead of three expensive retries.
                    repair={'strategy':'sampling','budget':24,'restarts':1,'separation_effort':'fast'}
                    attempts.append((2713,2,repair))
                    print(f'IRON_REPAIR job={job_id} unplaced={len(u)} attempts={len(attempts)}',flush=True)
                continue
            if detailed_try is None: detailed_try=_industrial_kits(payload,detailed=True)
            val,rows_try=br._validate_layout(detailed_try,p)
            if not val.get('ok'):
                print(f"IRON_VALIDATE_REJECT job={job_id} attempt={attempt_no} gap={val.get('minimumMeasuredGapMm')} outside={len(val.get('outsidePlate') or [])} conflicts={len(val.get('gapViolations') or [])}",flush=True)
                continue
            if rows_try:
                minx=min(g.bounds[0] for _,g in rows_try); maxx=max(g.bounds[2] for _,g in rows_try)
                miny=min(g.bounds[1] for _,g in rows_try); maxy=max(g.bounds[3] for _,g in rows_try)
                used_width=maxx-minx; used_height=maxy-miny
            else: used_width=br.PLATE_WIDTH_MM; used_height=br.PLATE_HEIGHT_MM
            score=(used_width,used_height,e)
            if best is None or score<best[0]: best=(score,p,u,e,n,v)
            # En modo fast alcanza con una solución completa certificable; el
            # frontend luego prueba 11, 12, etc. No gastamos CPU innecesaria.
            if mode=='fast': break
        except TimeoutError as exc:
            last_exc=exc
            print(f'IRON_REPAIR_TIMEOUT job={job_id} attempt={attempt_no} missing={first_unplaced}',flush=True)
            # The timed-out worker has been terminated. Try the remaining
            # deterministic alternative while the shared deadline permits.
            continue
        except Exception as exc: last_exc=exc
    if best is None:
        if first_unplaced is not None:
            return {'ok':False,'error':f'IronNest acomodo {sum(len(k["parts"]) for k in kits)-first_unplaced} piezas, pero faltaron {first_unplaced}. No se registro ninguna placa.','pieceCount':sum(len(k['parts']) for k in kits),'unplacedCount':first_unplaced,'unplacedIds':missing_ids,'timedOut':isinstance(last_exc,TimeoutError)},422
        if last_exc: raise last_exc
        return {'ok':False,'error':'IronNest no encontro una distribucion completa valida','pieceCount':sum(len(k['parts']) for k in kits)},422
    _,placements,unplaced,elapsed,item_count,vertex_count=best
    detailed=_industrial_kits(payload,detailed=True)
    validation,rows=br._validate_layout(detailed,placements)
    exact_gap=None
    exact_violations=[]
    for i in range(len(rows)):
        for j in range(i+1,len(rows)):
            gap=float(rows[i][1].distance(rows[j][1]))
            exact_gap=gap if exact_gap is None else min(exact_gap,gap)
            if gap<br.ABSOLUTE_MIN_GAP_MM-0.000001:
                exact_violations.append({'a':rows[i][0].get('instanceId'),
                                         'b':rows[j][0].get('instanceId'),
                                         'gapMm':round(gap,4)})
    validation['minimumMeasuredGapMm']=round(exact_gap,4) if exact_gap is not None else None
    if exact_violations:
        validation['ok']=False
        validation['gapViolations']=exact_violations[:12]
    strict_outside=[]
    for pose,geom in rows:
        x0,y0,x1,y1=geom.bounds
        if x0 < -.001 or y0 < -.001 or x1 > br.PLATE_WIDTH_MM+.001 or y1 > br.PLATE_HEIGHT_MM+.001:
            strict_outside.append(str(pose.get('instanceId')))
    if strict_outside:
        validation['ok']=False; validation['strictOutsidePlate']=strict_outside
    validation['geometryDetail']='industrial-svg-dense-curves-1mm'
    part_map={str(p['instanceId']):p for k in kits for p in k['parts']}
    placements=[{**p,'kitId':part_map[p['instanceId']]['kitId'],
                 'trimXCm':part_map[p['instanceId']]['trimXmm']/10,
                 'trimYCm':part_map[p['instanceId']]['trimYmm']/10} for p in placements]
    all_placed=len(placements)==item_count and not unplaced
    valid=bool(all_placed and validation.get('ok'))
    trace=uuid.uuid4().hex[:12]; preview=None
    if rows:
        br._BENCH_RESULTS[trace]=br._svg_preview(rows)
        preview=f'/benchmark-result/{trace}.svg'
    used_width_mm=0.0; used_height_mm=0.0; geometric_area_mm2=0.0
    if rows:
        used_width_mm=max(g.bounds[2] for _,g in rows)-min(g.bounds[0] for _,g in rows)
        used_height_mm=max(g.bounds[3] for _,g in rows)-min(g.bounds[1] for _,g in rows)
        geometric_area_mm2=sum(g.area for _,g in rows)
    occupancy_pct=(geometric_area_mm2/(br.PLATE_WIDTH_MM*br.PLATE_HEIGHT_MM)*100.0) if rows else 0.0
    return {'ok':valid,'engine':'IronNest industrial lab','parser':'industrial-kits','optimizationMode':mode,
            'traceId':trace,'kitCount':len(kits),'pieceCount':item_count,'placedCount':len(placements),
            'unplacedItemIndexes':unplaced,'elapsedSeconds':elapsed,'vertexCount':vertex_count,
            'workspaceMm':[br.PLATE_WIDTH_MM,br.PLATE_HEIGHT_MM],'gapMm':br.GAP_MM,
            'geometricOccupancyPct':round(occupancy_pct,3),'usedWidthMm':round(used_width_mm,3),'usedHeightMm':round(used_height_mm,3),
            'layoutValidation':validation,'placements':placements if valid else [],
            'previewSvgUrl':preview,
            'error':None if valid else 'No entraron y validaron todas las piezas del lote'},200 if valid else 422

def _industrial_worker(job_id,payload):
    acquired=_SOLVE_SEMAPHORE.acquire(timeout=IRON_QUEUE_TIMEOUT_SECONDS)
    if not acquired:
        with _JOB_LOCK:
            current=_JOBS.get(job_id) or {}
            if current.get('state')=='queued':
                _JOBS[job_id]={**current,'state':'failed','httpStatus':503,'result':{'ok':False,'error':'IronNest agotó el tiempo de espera en cola'},'finishedAt':time.time()}
        return
    try:
        started=time.time()
        with _JOB_LOCK:
            current=_JOBS.get(job_id) or {}
            _JOBS[job_id]={**current,'state':'running','startedAt':started,'deadlineAt':started+IRON_SOLVE_TIMEOUT_SECONDS+IRON_STATUS_GRACE_SECONDS}
        try:
            result,status=_execute_industrial(payload,job_id)
            with _JOB_LOCK:
                current=_JOBS.get(job_id) or {}
                # Un watchdog puede haber cerrado el job mientras el solver terminaba.
                if current.get('state')=='running':
                    _JOBS[job_id]={**current,'state':'done','httpStatus':status,'result':result,'finishedAt':time.time()}
        except Exception as exc:
            print(f'IRON_INDUSTRIAL_ERROR job={job_id} error={exc!r}',flush=True)
            with _JOB_LOCK:
                current=_JOBS.get(job_id) or {}
                if current.get('state')=='running':
                    _JOBS[job_id]={**current,'state':'failed','httpStatus':500,'result':{'ok':False,'error':str(exc)},'finishedAt':time.time()}
    finally:
        _SOLVE_SEMAPHORE.release()

@app.post('/ironnest/solve-start')
def ironnest_solve_start():
    if request.content_length and request.content_length>6_000_000:
        return jsonify(ok=False,error='Lote demasiado grande'),413
    payload=request.get_json(silent=True)
    if not isinstance(payload,dict): return jsonify(ok=False,error='Se espera JSON con kits'),400
    try:
        incoming=payload.get('kits')
        if not isinstance(incoming,list) or not incoming or len(incoming)>60:
            raise ValueError('Se requieren entre 1 y 60 kits')
        if sum(len(k.get('parts') or []) for k in incoming if isinstance(k,dict))>60:
            raise ValueError('El laboratorio admite como maximo 60 piezas por intento')
    except ValueError as exc:return jsonify(ok=False,error=str(exc)),422
    job_id=uuid.uuid4().hex[:12]
    created=time.time()
    with _JOB_LOCK:_JOBS[job_id]={'state':'queued','createdAt':created,'queueDeadlineAt':created+IRON_QUEUE_TIMEOUT_SECONDS}
    threading.Thread(target=_industrial_worker,args=(job_id,payload),daemon=True).start()
    return jsonify(ok=True,jobId=job_id,status='queued'),202

@app.get('/ironnest/solve-status')
def ironnest_solve_status():
    job_id=str(request.args.get('id') or '')
    with _JOB_LOCK:job=_JOBS.get(job_id)
    if not job:return jsonify(ok=False,error='Trabajo no encontrado'),404
    state=job.get('state')
    now=time.time()
    if state=='queued' and now>float(job.get('queueDeadlineAt') or now+1):
        with _JOB_LOCK:
            current=_JOBS.get(job_id) or {}
            if current.get('state')=='queued':
                current={**current,'state':'failed','httpStatus':503,'result':{'ok':False,'error':'IronNest agotó el tiempo de espera en cola'},'finishedAt':now}
                _JOBS[job_id]=current
            job=current
        state=job.get('state')
    if state=='running':
        # No confiamos exclusivamente en deadlineAt: los jobs creados por una
        # versión anterior del servicio o recuperados sin ese campo también
        # deben expirar. startedAt es la fuente autoritativa del tiempo activo.
        started=float(job.get('startedAt') or job.get('createdAt') or now)
        hard_deadline=started+IRON_SOLVE_TIMEOUT_SECONDS+IRON_STATUS_GRACE_SECONDS
        if now>hard_deadline:
            with _JOB_LOCK:
                current=_JOBS.get(job_id) or {}
                if current.get('state')=='running':
                    current={**current,'state':'failed','httpStatus':504,'result':{'ok':False,'error':f'IronNest excedió el límite duro de {IRON_SOLVE_TIMEOUT_SECONDS} segundos'},'finishedAt':now}
                    _JOBS[job_id]=current
                    print(f'IRON_WATCHDOG_TIMEOUT job={job_id} elapsed={round(now-started,1)}',flush=True)
                job=current
            state=job.get('state')
    if state in ('queued','running'):
        base=job.get('startedAt') or job.get('createdAt') or now
        return jsonify(ok=True,jobId=job_id,status=state,elapsedSeconds=round(now-base,1)),202
    result=job.get('result') or {}
    return jsonify(ok=bool(result.get('ok')),jobId=job_id,status='done' if result.get('ok') else 'error',result=result),200

