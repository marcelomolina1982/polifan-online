"""Opt-in benchmark only: compare direct addition with one-for-two exchange.
No persistence, order registration or SVG publication.
"""
from collections import Counter
from math import isfinite
import time
from ironnest_incremental import try_extend_one_complete_kit
from ironnest_exchange import try_exchange_one_for_two
from ironnest_sector import try_sector_growth
from ironnest_selection import choose_balanced
from ironnest_profiles import order_extras, PROFILES
from ironnest_full_repack import try_full_repack


def _model(k):
    return str(k['figure']).strip().casefold()


def compare_growth(kits, seed, *, validate, width_mm, height_mm, gap_mm, diagonal=False, sector=False, balanced=False, wall_seconds=None, rescue_only=False, fair_budget=False, profile='default', repack=None, repack_only=False):
    if profile not in PROFILES:raise ValueError('Perfil de búsqueda desconocido')
    start = time.monotonic()
    deadline = start + max(0, wall_seconds) if wall_seconds is not None else float('inf')
    def remaining_budget(cap):
        return max(0, min(cap, deadline-time.monotonic()))
    by_id = {str(k['kitId']): k for k in kits}
    part_ids = [str(p['instanceId']) for k in kits for p in k['parts']]
    if not 2 <= len(kits) <= 30 or len(by_id) != len(kits) or len(set(part_ids)) != len(part_ids):
        raise ValueError('Lote inválido o fuera de límites')
    if any(len(k['parts']) != 2 or not _model(k) or not isfinite(float(k['priority'])) for k in kits):
        raise ValueError('Se requieren kits de dos piezas, modelo y prioridad explícita')

    def certify(selected, placements):
        parts = {str(p['instanceId']): p for k in selected for p in k['parts']}
        ids = [str(p.get('instanceId') or '') for p in placements]
        bad = {'ok': False, 'minimumMeasuredGapMm': None}, []
        if len(ids) != len(parts) or set(ids) != set(parts):
            return bad
        for pose in placements:
            part = parts[str(pose['instanceId'])]
            if str(pose.get('kitId')) != str(part['kitId']):
                return bad
            if not all(isfinite(float(pose.get(key))) for key in ('xCm', 'yCm', 'angle')):
                return bad
            if not part.get('allowRotate', True) and abs(float(pose['angle']) % 360) > 1e-8:
                return bad
        cert, rows = validate(selected, placements)
        if not cert.get('ok') or len(rows) != len(parts):
            return bad
        if any(g.bounds[0] < -.001 or g.bounds[1] < -.001 or
               g.bounds[2] > width_mm+.001 or g.bounds[3] > height_mm+.001 for _, g in rows):
            return bad
        gap = min((a.distance(b) for i, (_, a) in enumerate(rows) for _, b in rows[i+1:]), default=0)
        if gap < gap_mm-1e-6:
            return bad
        return {**cert, 'minimumMeasuredGapMm': round(gap, 4), 'ok': True}, rows

    if not isinstance(seed, list) or not all(isinstance(p, dict) for p in seed):
        raise ValueError('Falta placa base')
    seed_ids = {str(p.get('instanceId')) for p in seed}
    old = [k for k in kits if all(str(p['instanceId']) in seed_ids for p in k['parts'])]
    if len(old) < 2 or not certify(old, seed)[0]['ok']:
        raise ValueError('La base no pasó la certificación estricta')
    old_ids = {str(k['kitId']) for k in old}
    extras = [k for k in kits if str(k['kitId']) not in old_ids]
    counts = Counter(_model(k) for k in old)

    def metrics(selected, placements, strategy):
        cert, rows = certify(selected, placements)
        if not cert.get('ok'):
            raise ValueError('Resultado sin certificar')
        models = Counter(_model(k) for k in selected)
        ids = {str(k['kitId']) for k in selected}
        part_map={str(p['instanceId']):p for k in selected for p in k['parts']}
        poses=[{**p,'trimXCm':float(part_map[str(p['instanceId'])].get('trimXmm',0))/10,
                    'trimYCm':float(part_map[str(p['instanceId'])].get('trimYmm',0))/10} for p in placements]
        used_width=max(g.bounds[2] for _,g in rows)-min(g.bounds[0] for _,g in rows)
        return {'strategy':strategy, 'kitCount':len(selected), 'pieceCount':len(placements),
                'distinctModels':len(models), 'maxModelRepeat':max(models.values()),
                'occupancyPct':round(100*sum(g.area for _,g in rows)/(width_mm*height_mm),3),
                'layoutValidation':cert, 'selectedKitIds':sorted(ids),
                'addedKitIds':sorted(ids-old_ids), 'removedKitIds':sorted(old_ids-ids),
                'usedWidthMm':round(used_width,3),'placements':poses}

    baseline = metrics(old, seed, 'base')
    # Reserve independent slices before search so a slow direct attempt cannot
    # consume all rescue time. With no sector, divide between direct/exchange.
    available = remaining_budget(42)
    slices = ({'direct':available*.40,'sector':available*.35,'exchange':available*.25}
              if sector else {'direct':available*.60,'sector':0,'exchange':available*.40}) if fair_budget else {'direct':12,'sector':15,'exchange':15}
    if repack_only:
        slices = {'direct':0,'sector':0,'exchange':0}
    direct = None
    direct_start = time.monotonic()
    ordered = order_extras([k for k in extras if counts[_model(k)]<max(counts.values())],counts,profile)
    for extra in ordered[:4]:
        # Prefer variety; do not increase the concentration of a single model.
        if counts[_model(extra)] >= max(counts.values()):
            continue
        remaining = remaining_budget(slices['direct']-(time.monotonic()-direct_start))
        if remaining <= 0:
            break
        result, _ = try_extend_one_complete_kit(old+[extra], seed, validate=certify,
             width_mm=width_mm, height_mm=height_mm, gap_mm=gap_mm, wall_seconds=min(3, remaining), diagonal=diagonal)
        if result is not None:
            direct = metrics(old+[extra], result, 'direct')
            break
    direct_elapsed = time.monotonic()-direct_start
    local = None
    def run_exchange():
        exchange_start = time.monotonic()
        result, reason = None, 'No solicitado o presupuesto agotado'
        exchange_budget = remaining_budget(slices['exchange'])
        if exchange_budget > 0 and not (rescue_only and (direct is not None or (fair_budget and local is not None))):
            result, reason = try_exchange_one_for_two(kits, seed, validate=certify, width_mm=width_mm,
                 height_mm=height_mm, gap_mm=gap_mm, wall_seconds=exchange_budget, max_attempts=6, diagonal=diagonal, profile=profile)
        exchange = None
        if result is not None:
            result_ids = {str(p['instanceId']) for p in result}
            selected = [k for k in kits if all(str(p['instanceId']) in result_ids for p in k['parts'])]
            if len(selected) != len(old)+1:
                raise ValueError('El intercambio no aumentó exactamente un kit')
            exchange = metrics(selected, result, 'exchange')
        exchange_elapsed = time.monotonic()-exchange_start
        return exchange, reason, exchange_elapsed
    def run_sector():
        local = None
        sector_reason = 'No solicitado'
        sector_start = time.monotonic()
        sector_budget = remaining_budget(slices['sector'])
        if sector and direct is None and sector_budget > 0:
            result, sector_reason = try_sector_growth(kits, seed, validate=certify, width_mm=width_mm,
                height_mm=height_mm, gap_mm=gap_mm, diagonal=diagonal, wall_seconds=sector_budget, profile=profile)
            if result is not None:
                result_ids = {str(p['instanceId']) for p in result}
                selected = [k for k in kits if all(str(p['instanceId']) in result_ids for p in k['parts'])]
                if len(selected) != len(old)+1 or not old_ids <= {str(k['kitId']) for k in selected}:
                    raise ValueError('Redistribución incompleta')
                local = metrics(selected, result, 'sector')
        sector_elapsed = time.monotonic()-sector_start
        return local, sector_reason, sector_elapsed
    if fair_budget:
        local, sector_reason, sector_elapsed = run_sector()
        exchange, reason, exchange_elapsed = run_exchange()
    else:
        exchange, reason, exchange_elapsed = run_exchange()
        local, sector_reason, sector_elapsed = run_sector()
    full = None
    if repack is not None and repack_only and remaining_budget(12)>0:
        poses=try_full_repack(kits,baseline,packer=repack,certify=certify,wall_seconds=remaining_budget(12))
        if poses is not None:
            chosen={str(p['kitId']) for p in poses}
            selected=[k for k in kits if str(k['kitId']) in chosen]
            if len(selected)==len(old)+1 and old_ids<=chosen:
                full=metrics(selected,poses,'full_repack')
    candidates = [x for x in (direct, local, exchange, full) if x is not None]
    best = max(candidates, key=lambda x: (x['kitCount'],x['distinctModels'],-x['maxModelRepeat'],x['occupancyPct'], -len(x['removedKitIds']), x['strategy']=='direct'), default=baseline)
    decisions=[]
    if balanced:
        for c,elapsed in ((direct,direct_elapsed),(exchange,exchange_elapsed),(local,sector_elapsed)):
            if c is not None:
                c['searchSeconds']=round(elapsed,3)
        best,decisions=choose_balanced(baseline,candidates,gap_mm=gap_mm)
    return {'ok':True, 'benchmarkOnly':True, 'balancedSelection':bool(balanced), 'selectionDecisions':decisions, 'diagonalSearch':bool(diagonal), 'improved':best is not baseline,
            'baseline':baseline, 'direct':direct, 'exchange':exchange, 'sector':local, 'fullRepack':full, 'best':best,
            'sectorSearch':bool(sector), 'sectorReason':sector_reason, 'sectorSeconds':round(sector_elapsed,3),
            'exchangeReason':reason, 'directSeconds':round(direct_elapsed,3),
            'exchangeSeconds':round(exchange_elapsed,3),
            'searchProfile':profile, 'fairBudget':bool(fair_budget), 'strategyBudgetSeconds':{k:round(v,3) for k,v in slices.items()},
            'elapsedSeconds':round(time.monotonic()-start,3)}
