"""Production-free synthetic regression for compact IronNest, no customer data."""
import inspect
from ironnest_benchmark_app import (
    _execute_industrial, _fastpack_rectangles, _industrial_kits,
    IRON_COMPACT_SETTINGS, IRON_COMPACT_DIAGONAL_SETTINGS,
    IRON_SELECTIVE_DIAGONALS, br
)
import ironnest_benchmark_app as motor

SVG='<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="60mm" viewBox="0 0 60 60"><rect width="60" height="60"/></svg>'
kits=[{
    'kitId': f'figure-{i}', 'figure': f'Synthetic {i}',
    'parts': [{
        'instanceId': f'figure-{i}-part-{j}', 'role': ('base' if j == 0 else 'tapa'),
        'svgText': SVG, 'sourceWidthCm': 6, 'sourceHeightCm': 6,
        'allowRotate': True
    } for j in range(2)]
} for i in range(10)]
payload={'optimizationMode': 'compact', 'kits': kits}
parsed=_industrial_kits(payload)
fast=_fastpack_rectangles(parsed)
assert fast is not None and len(fast)==20, 'A fallback must place twenty simple pieces'
exact=_industrial_kits(payload, detailed=True)
cert,_=br._validate_layout(exact, fast)
assert cert['ok'] and cert['minimumMeasuredGapMm']>=3, cert

assert IRON_COMPACT_SETTINGS['budget']<=24
assert IRON_COMPACT_SETTINGS['restarts']==1
assert IRON_COMPACT_DIAGONAL_SETTINGS['selective_diagonal_limit']==2
assert all(0<=a<360 for a in IRON_SELECTIVE_DIAGONALS)
assert all(a%90!=0 for a in IRON_SELECTIVE_DIAGONALS)
assert 'rotation_sets[index]=IRON_ROTATIONS+IRON_SELECTIVE_DIAGONALS' in inspect.getsource(motor._run_ironnest)

calls=[]
original=motor._run_ironnest
def always_timeout(*args,**kwargs):
    calls.append((kwargs.get('timeout_seconds'),args[2]))
    raise TimeoutError('synthetic solver timeout')
motor._run_ironnest=always_timeout
try:
    result,status=_execute_industrial(payload,'synthetic-compact-backup')
finally:
    motor._run_ironnest=original

assert status==200 and result['ok'], (status,result.get('error'))
assert result['pieceCount']==20 and result['placedCount']==20
assert len(result['placements'])==20
assert result['layoutValidation']['ok']
assert result['layoutValidation']['minimumMeasuredGapMm']>=3
assert len(calls)==2, calls
assert all(0<t<=60 for t,_ in calls),calls
assert calls[0][1]==IRON_COMPACT_SETTINGS
assert calls[1][1]['selective_diagonal_limit']==2 and calls[1][1]['solver_gap_mm']==motor.IRON_SOLVER_GAP_MM
print('OK: compact attempts are bounded, diagonal candidates are selective and a certified 20-piece baseline survives solver timeouts')
