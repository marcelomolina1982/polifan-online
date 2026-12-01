"""Validate an ALREADY placed industrial SVG with the actual IronNest certifier.

Usage (locally, in solver-service, without uploading private SVGs):
    python certify_existing_plate.py /path/to/plate.svg --expect-kits 16

This tool ONLY reads an SVG and reports the result. It neither runs nesting,
registers a cut, nor modifies order or stock data. It deliberately refuses
to call a result CERTIFIED when complete kits or exact geometry are missing.
"""
import argparse
from collections import Counter
from copy import deepcopy
import hashlib
import json
from pathlib import Path
from xml.etree import ElementTree as ET

import benchmark_routes as br

SVG_NS="http://www.w3.org/2000/svg"
PLATE_WIDTH_MM=br.PLATE_WIDTH_MM
PLATE_HEIGHT_MM=br.PLATE_HEIGHT_MM
MIN_GAP_MM=br.ABSOLUTE_MIN_GAP_MM


def validate_placed_svg(svg_bytes, expect_kits=None):
    root=ET.fromstring(svg_bytes)
    if root.tag.split('}')[-1].lower()!='svg':
        raise ValueError("El archivo no contiene un elemento SVG raiz")
    vb=str(root.attrib.get('viewBox') or '').replace(',',' ').split()
    if len(vb)!=4 or [round(float(n),4) for n in vb]!=[0.,0.,PLATE_WIDTH_MM,PLATE_HEIGHT_MM]:
        raise ValueError("El viewBox debe ser 0 0 1230 580 para conservar medidas fisicas")
    groups=[g for g in root if g.tag.split('}')[-1].lower()=='g'
            and g.get('data-instance')]
    if not groups:
        raise ValueError("No hay piezas etiquetadas data-instance en la placa")

    kits_by_id={}
    placements=[]
    seen=set()
    errors=[]
    for group in groups:
        iid=str(group.get('data-instance') or '')
        kid=str(group.get('data-kit') or '')
        if not iid or not kid or iid in seen:
            errors.append(f"Identificador repetido o ausente: {iid!r}, kit={kid!r}")
            continue
        seen.add(iid)
        wrapper=ET.Element(f'{{{SVG_NS}}}svg',{
            'width':f'{PLATE_WIDTH_MM:g}mm',
            'height':f'{PLATE_HEIGHT_MM:g}mm',
            'viewBox':f'0 0 {PLATE_WIDTH_MM:g} {PLATE_HEIGHT_MM:g}'
        })
        wrapper.append(deepcopy(group))
        piece_text=ET.tostring(wrapper,encoding='unicode')
        try:
            geom,trim_x,trim_y=br.core.svg_to_geometry(
                piece_text,PLATE_WIDTH_MM/10,PLATE_HEIGHT_MM/10,
                solver_tolerance_mm=.02,max_vertices=5000,curve_step_mm=1.0
            )
            if geom.is_empty or geom.area<=0:
                raise ValueError("Contorno sin superficie")
        except Exception as exc:
            errors.append(f"{iid}: {exc}")
            continue
        kit=kits_by_id.setdefault(kid,{'kitId':kid,'parts':[]})
        kit['parts'].append({'instanceId':iid,'name':iid,'geom':geom})
        placements.append({'instanceId':iid,'kitId':kid,'name':iid,
                           'xCm':trim_x/10,'yCm':trim_y/10,'angle':0})

    kits=list(kits_by_id.values())
    counts=Counter(g.get('data-kit') for g in groups)
    incomplete={k:n for k,n in counts.items() if n!=2}
    if incomplete: errors.append(f"Figuras incompletas o duplicadas: {incomplete}")
    if expect_kits is not None and len(kits)!=expect_kits:
        errors.append(f"Se esperaban {expect_kits} figuras, pero se encontraron {len(kits)}")
    if len(placements)!=len(groups):
        errors.append("La geometria no pudo reconstruirse para todas las piezas")

    check,rows=br._validate_layout(kits,placements)
    strict_outside=[]
    border_min=None
    for pose,g in rows:
        x0,y0,x1,y1=g.bounds
        border=min(x0,y0,PLATE_WIDTH_MM-x1,PLATE_HEIGHT_MM-y1)
        border_min=border if border_min is None else min(border_min,border)
        if border<-.001:strict_outside.append(str(pose['instanceId']))
    min_gap=check.get('minimumMeasuredGapMm')
    valid=bool(check.get('ok') and not strict_outside and not errors and
               isinstance(min_gap,(int,float)) and min_gap>=MIN_GAP_MM and
               len(rows)==len(groups))
    return {
      'ok':valid,'certificate':'IRONNEST_OFFICIAL_GEOMETRY_FUNCTIONS',
      'svgSha256':hashlib.sha256(svg_bytes).hexdigest(),
      'plateMm':[PLATE_WIDTH_MM,PLATE_HEIGHT_MM],
      'completeKits':sum(n==2 for n in counts.values()),
      'pieces':len(groups),'checkedPieces':len(rows),
      'minimumMeasuredGapMm':min_gap,
      'minimumBorderMm':round(border_min,4) if border_min is not None else None,
      'minimumRequiredGapMm':MIN_GAP_MM,
      'outsidePlate':check.get('outsidePlate',[]),
      'strictOutsidePlate':strict_outside,
      'gapViolations':check.get('gapViolations',[]),
      'errors':errors,
      'readyForCutting':False,
      'notice':"Solo validacion geometrica; no habilita cortes ni registra produccion"
    }


def main():
    parser=argparse.ArgumentParser(description="Certificacion local de SVG ya acomodado")
    parser.add_argument('svg',type=Path)
    parser.add_argument('--expect-kits',type=int,default=None)
    parser.add_argument('--report',type=Path,default=None)
    args=parser.parse_args()
    result=validate_placed_svg(args.svg.read_bytes(),args.expect_kits)
    report=json.dumps(result,ensure_ascii=False,indent=2)
    if args.report:args.report.write_text(report,encoding='utf-8')
    print(report)
    raise SystemExit(0 if result['ok'] else 2)

if __name__=='__main__': main()
