"""Deterministic bounded search profiles. No random state or persistence."""

PROFILES=('default','large_first','small_first','alternate')

def area(k):
    return sum(p['geom'].area for p in k['parts'])

def model(k):
    return str(k['figure']).strip().casefold()

def order_extras(kits,counts,profile):
    if profile not in PROFILES:
        raise ValueError('Perfil de búsqueda desconocido')
    def key(k):
        return (counts[model(k)],k['priority'],area(k),str(k['kitId']))
    if profile=='default':
        return sorted(kits,key=key)
    if profile=='large_first':
        return sorted(kits,key=lambda k:(counts[model(k)],-area(k),k['priority'],str(k['kitId'])))
    if profile=='small_first':
        return sorted(kits,key=lambda k:(area(k),counts[model(k)],k['priority'],str(k['kitId'])))
    ordered=sorted(kits,key=key)
    return ordered[4:]+ordered[:4] if len(ordered)>4 else list(reversed(ordered))

def order_groups(groups,profile):
    if profile=='default':return groups
    if profile=='large_first':return sorted(groups,key=lambda g:-sum(area(k) for k in g))
    if profile=='small_first':return sorted(groups,key=lambda g:sum(area(k) for k in g))
    return groups[3:]+groups[:3] if len(groups)>3 else list(reversed(groups))
