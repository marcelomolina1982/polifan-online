"""Read-only batch audit; fetch each current public photo once.
Outputs verified smaller WebP derivatives only. No originals persisted.
No credentials or database writes. Stale source snapshots fail closed."""
import base64,concurrent.futures,hashlib,io,json,math,urllib.parse,urllib.request
from pathlib import Path
from PIL import Image,ImageOps,ImageChops,ImageStat
ROOT="https://eftksimpkkvmyfurwqii.supabase.co/functions/v1/catalog-image"
OUT=Path("catalog-variants-batch")
OUT.mkdir(exist_ok=True)
(OUT/"webp").mkdir(exist_ok=True)
Image.MAX_IMAGE_PIXELS=20_000_000
rows=json.loads(Path("docs/experiments/catalog-variant-source-manifest.json").read_text())
assert 0<len(rows)<=200 and sum(r["bytes"] for r in rows)<30_000_000
assert len({r["product_id"] for r in rows})==len(rows)
def hash_bytes(b): return hashlib.sha256(b).hexdigest()
def psnr(ref,decoded):
    rms=ImageStat.Stat(ImageChops.difference(ref,decoded)).rms
    mse=sum(x*x for x in rms)/len(rms)
    return round(10*math.log10(255**2/mse),2) if mse else 99.0
def process(row):
    pid=row["product_id"]
    try:
        req=urllib.request.Request(ROOT+"?"+urllib.parse.urlencode({"id":pid}),headers={"User-Agent":"PolifanCatalogVariantAudit/2.0"})
        with urllib.request.urlopen(req,timeout=20) as res:
            assert res.status==200
            raw=res.read(row["bytes"]+1)
        assert len(raw)==row["bytes"],"source length changed"
        canonical=b"data:"+row["mime"].encode()+b";base64,"+base64.b64encode(raw)
        assert hash_bytes(canonical)==row["source_sha256"],"source hash changed"
        with Image.open(io.BytesIO(raw)) as src:
            assert src.format=={"image/jpeg":"JPEG","image/webp":"WEBP"}[row["mime"]]
            original=ImageOps.exif_transpose(src)
            mode="RGBA" if "A" in original.getbands() or "transparency" in original.info else "RGB"
            original=original.convert(mode)
        out={**row,"dimensions":list(original.size),"variants":[]}
        for size,quality,min_psnr in [(480,82,29),(800,86,32)]:
            ref=original.copy()
            ref.thumbnail((size,size),Image.Resampling.LANCZOS)
            assert max(ref.size)<=size
            chosen=None
            for q in sorted(set([quality, min(94,quality+6),94])):
                buffer=io.BytesIO()
                ref.save(buffer,"WEBP",quality=q,method=6,exact=True)
                blob=buffer.getvalue()
                with Image.open(io.BytesIO(blob)) as d:
                    decoded=d.convert(mode)
                assert decoded.size==ref.size
                score=psnr(ref,decoded)
                if mode=="RGBA" and decoded.getchannel("A").tobytes()!=ref.getchannel("A").tobytes(): continue
                if score>=min_psnr and 16<=len(blob)<min(len(raw),500001):
                    chosen=(blob,q,score);break
            if chosen is None:
                out["variants"].append({"size":size,"status":"original_fallback","delivery_bytes":len(raw)})
                continue
            blob,q,score=chosen
            digest=hash_bytes(blob)
            name=hash_bytes(pid.encode())[:24]+f"-{size}.webp"
            (OUT/"webp"/name).write_bytes(blob)
            out["variants"].append({"size":size,"status":"generated","quality":q,"psnr_db":score,"width":ref.width,"height":ref.height,"delivery_bytes":len(blob),"file":"webp/"+name,"version":"h-"+row["source_sha256"]+"-"+digest,"variant_sha256":digest})
        return out
    except Exception as exc:
        return {**row,"error":type(exc).__name__+": "+str(exc)[:180],"variants":[]}
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
    results=list(pool.map(process,rows))
errors=[r for r in results if "error" in r]
report={"sources":len(rows),"verified_sources":len(rows)-len(errors),"source_bytes":sum(r["bytes"] for r in rows),"errors":errors,"sizes":[]}
for size in (480,800):
    variants=[v for r in results for v in r["variants"] if v["size"]==size]
    generated=[v for v in variants if v["status"]=="generated"]
    total=sum(v["delivery_bytes"] for v in variants)+sum(r["bytes"] for r in errors)
    report["sizes"].append({"size":size,"generated":len(generated),"original_fallback":len(variants)-len(generated),"delivery_bytes":total,"reduction_pct":round(100*(1-total/report["source_bytes"]),2),"stored_bytes":sum(v["delivery_bytes"] for v in generated),"min_psnr_db":min((v["psnr_db"] for v in generated),default=None)})
(OUT/"manifest.json").write_text(json.dumps(results,indent=2))
(OUT/"summary.json").write_text(json.dumps(report,indent=2))
print("SUMMARY",json.dumps(report),flush=True)
assert not errors,"Source changed or download failed; do not publish incomplete batch"
