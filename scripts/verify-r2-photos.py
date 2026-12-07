import json,hashlib,urllib.request,concurrent.futures
from pathlib import Path
rows=json.loads(Path("scripts/r2-export-manifest.json").read_text())
base="https://polifan-fotos.marcelo-molina1982.workers.dev/"
def check(r):
    url=base+r["filename"]
    with urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"PolifanR2VerifiedMigration/1.0","Origin":"https://polifan-online.vercel.app"}),timeout=25) as resp:
        assert resp.status==200
        assert resp.headers.get_content_type()=="image/"+r["format"]
        assert resp.headers.get("Access-Control-Allow-Origin")=="*"
        raw=resp.read(int(r["bytes"])+1)
    assert len(raw)==int(r["bytes"])
    assert hashlib.sha256(raw).hexdigest()==r["sha256"]
    return r["product_id"]
ok=[]
errors=[]
with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
    futures={pool.submit(check,r):r for r in rows}
    for f in concurrent.futures.as_completed(futures):
        try: ok.append(f.result())
        except Exception as e:
            errors.append({"id":futures[f]["product_id"],"error":str(e)})
            print("R2_ERROR "+json.dumps(errors[-1]),flush=True)
print("R2_VERIFY "+json.dumps({"expected":len(rows),"verified":len(ok),"errors":len(errors),"bytes":sum(r["bytes"] for r in rows if r["product_id"] in ok)}),flush=True)
if errors or len(ok)!=168: raise SystemExit("R2 verification incomplete")
