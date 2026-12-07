import urllib.request, urllib.error, json
base="https://polifan-fotos.marcelo-molina1982.workers.dev"
origin="https://polifan-online.vercel.app"
def request(path,method,headers={},data=None):
    try: r=urllib.request.urlopen(urllib.request.Request(base+path,method=method,headers={"User-Agent":"PolifanR2VerifiedMigration/1.0",**headers},data=data),timeout=20)
    except urllib.error.HTTPError as e: r=e
    with r: return r.status,dict((k.lower(),v) for k,v in r.headers.items()),r.read()
status,h,b=request("/upload/verification-test","OPTIONS",{"Origin":origin,"Access-Control-Request-Method":"POST","Access-Control-Request-Headers":"authorization,apikey,content-type"})
print("PREFLIGHT",status,b[:200],flush=True)
assert status==204 and h.get("access-control-allow-origin")==origin and "authorization" in h.get("access-control-allow-headers",""),(status,h)
assert request("/upload/verification-test","OPTIONS",{"Origin":"https://example.org"})[0]==403
assert request("/upload/verification-test","POST",{"Origin":origin,"Content-Type":"image/png"},b"invalid")[0]==403
assert request("/upload/verification-test","POST",{"Origin":"https://example.org","Content-Type":"image/png"},b"invalid")[0]==403
assert request("/upload/verification-test","GET")[0]==405
assert request("/abejita-fa02b93b67eec94f.webp","HEAD")[0]==200
print("WORKER_OK: CORS, anonymous denial, foreign origin denial, method restrictions, legacy reads. No image written.")
