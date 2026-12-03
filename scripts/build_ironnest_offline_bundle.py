"""Build an OFFLINE bundle of the existing source functions, no customer files.

Extract the original functions verbatim through Python AST, include the
lightweight SVG path parser, then zip. The original function definitions
are not rewritten or reimplemented.
"""
import ast
import inspect
import pathlib
import shutil
import sys
import zipfile

root=pathlib.Path(__file__).resolve().parents[1]
source=root/'solver-service'
out=root/'ironnest_offline_bundle'
if out.exists():shutil.rmtree(out)
out.mkdir()

def extract(path,names,preamble):
    code=path.read_text(encoding='utf-8')
    tree=ast.parse(code)
    functions={n.name:n for n in tree.body if isinstance(n,(ast.FunctionDef,ast.AsyncFunctionDef))}
    missing=[n for n in names if n not in functions]
    if missing:raise RuntimeError(f'Missing exact source functions: {missing}')
    parts=[preamble]
    for name in names:
        n=functions[name]
        parts.append(ast.get_source_segment(code,n))
    return '\n\n'.join(parts)+'\n'

core_names=[
    '_n','_mat_mul','_transform_matrix','_apply','_points_attr',
    '_sample_path','_cap_ring_vertices','_solver_simplify_polygon','svg_to_geometry'
]
core_head='''# Verbatim functions extracted from solver-service/app.py
from xml.etree import ElementTree as ET
import re
import math
from shapely.geometry import Polygon, Point, box
from shapely.ops import unary_union
from shapely.affinity import translate, scale as affinity_scale
from svgpathtools import parse_path
'''
(out/'offline_core.py').write_text(extract(source/'app.py',core_names,core_head),encoding='utf-8')

validate_names=['_part_map','_placed_geometries','_validate_layout']
validator_head='''# Verbatim functions extracted from solver-service/benchmark_routes.py
from shapely.affinity import rotate as shp_rotate, translate as shp_translate
import offline_core as core
PLATE_WIDTH_MM=1230.0
PLATE_HEIGHT_MM=580.0
GAP_MM=3.0
ABSOLUTE_MIN_GAP_MM=3.0
'''
(out/'benchmark_routes.py').write_text(extract(source/'benchmark_routes.py',validate_names,validator_head),encoding='utf-8')

for name in ('certify_existing_plate.py','test_certify_existing_plate.py'):
    shutil.copy2(source/name,out/name)
import svgpathtools
package=pathlib.Path(inspect.getfile(svgpathtools)).parent
shutil.copytree(package,out/'svgpathtools',ignore=shutil.ignore_patterns('__pycache__','*.pyc'))
(out/'README.txt').write_text('''PRIVATE OFFLINE VALIDATION BUNDLE (no customer SVG data).
Unzip this bundle, place your own SVG elsewhere, then run:
  python certify_existing_plate.py /path/to/plate.svg --expect-kits 16 --report report.json
The parser and certifier functions are extracted unchanged from the
experimental IronNest backend. Only module imports and constants are
supplied to avoid installing the web service, job queue, or solver.
Requires shapely, numpy, scipy and svgwrite in the running environment.
No data is sent to GitHub or other network services.
The tool reports geometry only. It does NOT authorize or register cutting.
''',encoding='utf-8')
zip_path=root/'ironnest_offline_bundle.zip'
with zipfile.ZipFile(zip_path,'w',zipfile.ZIP_DEFLATED) as archive:
    for path in out.rglob('*'):
        if path.is_file():archive.write(path,path.relative_to(out))
print(f'Built {zip_path}, {zip_path.stat().st_size} bytes')
