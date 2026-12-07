import json,hashlib,base64
from pathlib import Path
root=Path("webp-review")
records=json.loads((root/"manifest.json").read_text())
selected=sorted([r for r in records if not r["in_main"]],key=lambda r:r["webp_bytes"])[:10]
assert len(selected)==10
for r in selected:
    p=r["product_id"]
    original=(root/"originales"/(p+".jpg")).read_bytes()
    new=(root/"optimizadas"/(p+".webp")).read_bytes()
    assert hashlib.sha256(original).hexdigest()==r["original_sha256"]
    assert hashlib.sha256(new).hexdigest()==r["webp_sha256"]
    assert hashlib.md5(b"data:image/jpeg;base64,"+base64.b64encode(original)).hexdigest()==r["original_hash"]
    b64=base64.b64encode(new).decode("ascii")
    print("PILOT_META "+json.dumps({k:r[k] for k in ("product_id","original_hash","version","original_bytes","webp_bytes","webp_sha256")},separators=(",",":")),flush=True)
    for i in range(0,len(b64),3000):
        print("PILOT_DATA "+p+" "+str(i//3000)+" "+b64[i:i+3000],flush=True)
print("PILOT_DONE 10",flush=True)
