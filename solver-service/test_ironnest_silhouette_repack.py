"""Synthetic complete-kit test for the experimental silhouette repacker.

No customer orders or SVGs. Exact br._validate_layout must approve every
returned candidate before _execute_industrial may report a certified plate.
"""
import ironnest_benchmark_app as motor

SVG='<svg xmlns="http://www.w3.org/2000/svg" width="70mm" height="120mm" viewBox="0 0 70 120"><path d="M 0,0 L 70,0 L 70,120 L 0,120 Z"/></svg>'
kits=[{'kitId':f'figure-{i}','figure':f'Synthetic {i}','parts':[
    {'instanceId':f'figure-{i}-part-{j}','role':('base' if j==0 else 'tapa'),
     'svgText':SVG,'sourceWidthCm':7,'sourceHeightCm':12,'allowRotate':True}
    for j in range(2)
]} for i in range(16)]
payload={'optimizationMode':'compact','kits':kits}
parsed=motor._industrial_kits(payload)
placement=motor._raster_pack_outlines(parsed,max_attempts=4,wall_seconds=10)
assert placement is not None and len(placement)==32,placement
ids={p['instanceId'] for p in placement}
assert len(ids)==32
cert,rows=motor.br._validate_layout(motor._industrial_kits(payload,detailed=True),placement)
assert cert.get('ok') and cert['minimumMeasuredGapMm']>=3,cert
assert len(rows)==32

# Force both costly solvers to time out: the previously certified raster
# candidate must survive, and no partial kit may be returned.
shelf,solver=motor._fastpack_rectangles,motor._run_ironnest
motor._fastpack_rectangles=lambda _:None
def timeout(*args,**kwargs):raise TimeoutError('synthetic solver timeout')
motor._run_ironnest=timeout
try:
    outcome,status=motor._execute_industrial(payload,'synthetic-16-raster-backup')
finally:
    motor._fastpack_rectangles=shelf;motor._run_ironnest=solver
assert status==200 and outcome['ok'],(status,outcome)
assert outcome['pieceCount']==outcome['placedCount']==32
assert len(outcome['placements'])==32
assert outcome['layoutValidation']['ok'] and outcome['layoutValidation']['minimumMeasuredGapMm']>=3
assert len(set(p['instanceId'] for p in outcome['placements']))==32
print('OK: 16 synthetic complete kits survive both solver timeouts via EXACT-certified silhouette packing')
