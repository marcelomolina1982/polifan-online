"""Transparent benchmark ranking; no persistence or production decisions."""
from math import isfinite


def choose_balanced(baseline, candidates, *, gap_mm):
    """Require complete certified growth, no loss of material coverage or variety.

    Prefer retaining the original kits, then count, area, diversity and time.
    Replacement is admissible only if the caller's exchange strategy already
    enforces priority. No weighted score or silent reduction in gap.
    """
    eligible=[]
    decisions=[]
    old_ids=set(baseline['selectedKitIds'])
    for candidate in candidates:
        if candidate is None:
            continue
        c=candidate
        reasons=[]
        cert=c.get('layoutValidation') or {}
        gap=cert.get('minimumMeasuredGapMm')
        occ=c.get('occupancyPct')
        ids=set(c.get('selectedKitIds') or [])
        if not cert.get('ok') or not isinstance(gap,(float,int)) or not isfinite(gap) or gap<gap_mm:
            reasons.append('geometria_no_certificada')
        if (c.get('kitCount',0)<=baseline['kitCount'] or
            c.get('pieceCount')!=2*c.get('kitCount',0) or len(ids)!=c.get('kitCount')):
            reasons.append('crecimiento_incompleto')
        if not isinstance(occ,(int,float)) or not isfinite(occ) or occ>100 or occ<baseline['occupancyPct']:
            reasons.append('ocupacion_inferior_o_invalida')
        if c.get('distinctModels',0)<baseline['distinctModels'] or c.get('maxModelRepeat',999)>baseline['maxModelRepeat']:
            reasons.append('variedad_inferior')
        if set(c.get('removedKitIds') or [])!=old_ids-ids or set(c.get('addedKitIds') or [])!=ids-old_ids:
            reasons.append('identificadores_inconsistentes')
        decisions.append({'strategy':c['strategy'],'eligible':not reasons,'reasons':reasons})
        if not reasons:eligible.append(c)
    def rank(c):
        return (c['kitCount'],-len(c['removedKitIds']),c['occupancyPct'],
                c['distinctModels'],-c['maxModelRepeat'],-c.get('searchSeconds',0))
    return max(eligible,key=rank,default=baseline),decisions
