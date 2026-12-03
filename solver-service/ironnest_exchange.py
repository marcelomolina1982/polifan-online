"""Staging-only bounded one-for-two complete-kit exchange."""
from collections import Counter
from itertools import combinations
import time
from ironnest_incremental import try_extend_one_complete_kit


def _model(kit):
    return str(kit.get('figure') or '').strip().casefold()


def _diversity(kits):
    counts = Counter(_model(k) for k in kits)
    return len(counts), max(counts.values(), default=0)


def _priority(kit):
    try:
        return float(kit.get('priority', float('inf')))
    except (ValueError, TypeError):
        return float('inf')


def _area(kit):
    return sum(p['geom'].area for p in kit['parts'])


def try_exchange_one_for_two(kits, seed_placements, *, validate,
                             width_mm=1230, height_mm=580, gap_mm=3.0,
                             wall_seconds=15.0, max_attempts=6, diagonal=False, profile='default'):
    """Return a fully certified N+1 layout and reason, or None and reason.

    Only replace a kit with two at least as urgent; never reduce distinct
    models or raise the maximum count of any one model. Keep seed untouched.
    """
    deadline = time.monotonic() + max(0, wall_seconds)
    if not kits or not seed_placements or len(kits) > 30:
        return None, 'Falta una base o el lote supera el límite'
    by_kit = {str(k['kitId']): {str(p['instanceId']) for p in k['parts']} for k in kits}
    all_ids = [str(p['instanceId']) for k in kits for p in k['parts']]
    ids = [str(p.get('instanceId') or '') for p in seed_placements]
    fixed = set(ids)
    if (len(by_kit) != len(kits) or any(not k['parts'] or not _model(k) for k in kits)
            or len(all_ids) != len(set(all_ids)) or len(ids) != len(fixed)
            or not all(ids)):
        return None, 'Identificadores o modelos inválidos'
    old = [k for k in kits if by_kit[str(k['kitId'])] <= fixed]
    expected = set().union(*(by_kit[str(k['kitId'])] for k in old))
    if expected != fixed or len(old) < 2:
        return None, 'Base incompleta o desconocida'
    cert, rows = validate(old, seed_placements)
    if not cert.get('ok') or len(rows) != len(ids) or float(cert.get('minimumMeasuredGapMm') or 0) < gap_mm:
        return None, 'Base no certificada'
    extras = [k for k in kits if not (by_kit[str(k['kitId'])] & fixed) and len(k['parts']) == 2]
    distinct, max_repeat = _diversity(old)
    attempts = []
    for victim in old:
        if len(victim['parts']) != 2:
            continue
        kept = [k for k in old if k is not victim]
        for a, b in combinations(extras, 2):
            if max(_priority(a), _priority(b)) > _priority(victim):
                continue
            d, r = _diversity(kept + [a, b])
            if d < distinct or r > max_repeat:
                continue
            # Prefer diversity, then net area freed; priority breaks ties.
            score = (-d, r, _area(a) + _area(b) - _area(victim), max(_priority(a), _priority(b)))
            attempts.append((score, victim, kept, a, b))
    attempts.sort(key=lambda item: item[0])
    if profile=='large_first':attempts.sort(key=lambda item:-(_area(item[3])+_area(item[4])))
    elif profile=='small_first':attempts.sort(key=lambda item:_area(item[3])+_area(item[4]))
    elif profile=='alternate':attempts=attempts[6:]+attempts[:6] if len(attempts)>6 else list(reversed(attempts))
    for _, victim, kept, a, b in attempts[:max(0, max_attempts)]:
        if time.monotonic() >= deadline:
            break
        base = [dict(p) for p in seed_placements if str(p['instanceId']) not in by_kit[str(victim['kitId'])]]
        first, second = sorted((a,b), key=_area, reverse=profile not in ('small_first','alternate'))
        opts = dict(validate=validate, width_mm=width_mm, height_mm=height_mm, gap_mm=gap_mm, diagonal=diagonal)
        intermediate, _ = try_extend_one_complete_kit(kept+[first], base,
            wall_seconds=min(3.0, max(0, deadline-time.monotonic())), **opts)
        if intermediate is None or time.monotonic() >= deadline:
            continue
        final, _ = try_extend_one_complete_kit(kept+[first,second], intermediate,
            wall_seconds=min(3.0, max(0, deadline-time.monotonic())), **opts)
        if final is None:
            continue
        final_kits = kept+[first,second]
        expected = set().union(*(by_kit[str(k['kitId'])] for k in final_kits))
        got = [str(p.get('instanceId') or '') for p in final]
        if len(got) != len(expected) or set(got) != expected:
            continue
        cert, rows = validate(final_kits, final)
        if cert.get('ok') and len(rows) == len(got) and float(cert.get('minimumMeasuredGapMm') or 0) >= gap_mm:
            return final, 'Intercambio 1 por 2 certificado'
    return None, 'Sin intercambio certificado dentro del presupuesto'
