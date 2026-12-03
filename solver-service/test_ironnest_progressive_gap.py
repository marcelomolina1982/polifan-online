"""Verify progressive solver clearance cannot undercut exact certification."""
import ironnest_benchmark_app as motor

class FakeQueue:
    def __init__(self):
        self.answer=None
    def put(self,value):
        self.answer=value

calls=[]
original=motor.ironnest.nest
def spy(*args,**kwargs):
    calls.append(kwargs.get('min_sep'))
    return {'placements':[]}
motor.ironnest.nest=spy
try:
    items=[[(0.,0.),(10.,0.),(10.,10.),(0.,10.)]]
    bounds=[(0.,0.),(1230.,0.),(1230.,580.),(0.,580.)]
    rotations=[[0.]]
    for settings in (
        motor.IRON_COMPACT_SETTINGS,
        motor.IRON_COMPACT_DIAGONAL_SETTINGS,
        {**motor.IRON_COMPACT_DIAGONAL_SETTINGS,'solver_gap_mm':1.5},
    ):
        q=FakeQueue()
        motor._solve_process(items,bounds,rotations,q,settings,1777,3)
        assert q.answer and q.answer[0]=='ok',q.answer
finally:
    motor.ironnest.nest=original

assert calls==[motor.IRON_SOLVER_GAP_MM,3.5,motor.br.ABSOLUTE_MIN_GAP_MM],calls
assert motor.br.ABSOLUTE_MIN_GAP_MM==3.0
assert motor._compact_retry_settings(False)['solver_gap_mm']==3.5
assert motor._compact_retry_settings(True)['solver_gap_mm']==motor.IRON_SOLVER_GAP_MM
assert all(gap>=motor.br.ABSOLUTE_MIN_GAP_MM for gap in calls)
print('OK: normal clearance 4.5mm, compact diagonal second-pass 3.5mm, hard lower bound 3mm')
