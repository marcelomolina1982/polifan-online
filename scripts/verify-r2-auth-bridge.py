import urllib.request,urllib.error,json
base="https://eftksimpkkvmyfurwqii"
def request(url,method="POST",data=b"{}",headers={}):
    try:r=urllib.request.urlopen(urllib.request.Request(url,method=method,data=data,headers={"User-Agent":"PolifanR2VerifiedMigration/1.0","Content-Type":"application/json",**headers}),timeout=20)
    except urllib.error.HTTPError as e:r=e
    with r:return r.status,r.headers.get("Content-Type",""),r.read(5000)
u=base+".functions.supabase.co/authorize-r2-upload"
s,t,b=request(u)
print("AUTH_BRIDGE_ANON",s,t,b[:100])
assert s in (401,403) and json.loads(b) is False
s,t,b=request(u,headers={"Authorization":"Bearer invalid-test-token"})
print("AUTH_BRIDGE_INVALID",s,t,b[:100])
assert s in (401,403) and json.loads(b) is False
s,t,b=request(base+".supabase.co/auth/v1/.well-known/jwks.json",method="GET",data=None)
try: print("JWKS_PUBLIC_ALGORITHMS",s,[k.get("alg",k.get("kty")) for k in json.loads(b).get("keys",[])])
except Exception: print("JWKS_UNAVAILABLE",s)
print("AUTH_BRIDGE_OK: refuses anonymous and invalid JWT")
