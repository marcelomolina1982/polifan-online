"""Read-only full catalog JPEG audit; download each public image once, no writes."""
import io, json, math, hashlib, urllib.request, urllib.parse, base64, concurrent.futures
from pathlib import Path
from PIL import Image, ImageChops, ImageStat, ImageOps
BASE="https://tu-vida-en-tinta-catalogo-v2.vercel.app/api/catalog-image/"
manifest=json.loads(Path("scripts/catalog-webp-manifest.json").read_text())
def evaluate(row):
    product=row["product_id"]
    url=BASE+urllib.parse.quote(product,safe="")+"?v="+str(row["version"])
    with urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"PolifanCatalogReadOnlyQualityCheck/1.0"}),timeout=30) as response:
        if response.headers.get_content_type()!="image/jpeg":
            raise ValueError("Expected JPEG")
        raw=response.read(2_000_000)
    # Ensure the cache delivered exactly the bytes present at the time of the manifest.
    data_url="data:image/jpeg;base64,"+base64.b64encode(raw).decode("ascii")
    if hashlib.md5(data_url.encode()).hexdigest()!=row["original_hash"]:
        raise ValueError("Image changed or cached bytes mismatch")
    source=Image.open(io.BytesIO(raw))
    assert source.format=="JPEG"
    image=ImageOps.exif_transpose(source).convert("RGB")
    alternatives=[]
    for quality in [88,92,95]:
        out=io.BytesIO()
        image.save(out,format="WEBP",quality=quality,method=6)
        decoded=Image.open(io.BytesIO(out.getvalue())).convert("RGB")
        assert decoded.size==image.size
        stat=ImageStat.Stat(ImageChops.difference(image,decoded))
        mse=sum(x*x for x in stat.rms)/3
        psnr=99 if mse==0 else 10*math.log10(255**2/mse)
        alternatives.append({"quality":quality,"bytes":len(out.getvalue()),"reduction_pct":round(100*(1-len(out.getvalue())/len(raw)),2),"psnr_db":round(psnr,2),"mean_absolute_error":round(sum(stat.mean)/3,3)})
    accepted=[a for a in alternatives if a["psnr_db"]>=40 and a["reduction_pct"]>=20]
    choice=max(accepted,key=lambda x:x["quality"],default=None)
    return {"product":product,"width":image.width,"height":image.height,"jpeg_bytes":len(raw),"in_main":row["in_main"],"accepted":choice,"alternatives":alternatives}
results=[]
errors=[]
# Four workers, each image downloaded only once. No retries or cache busting.
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
    pending={pool.submit(evaluate,row):row for row in manifest}
    for future in concurrent.futures.as_completed(pending):
        try:
            result=future.result()
            results.append(result)
            print("WEBP_RESULT "+json.dumps(result,separators=(",",":")),flush=True)
        except Exception as e:
            errors.append({"product":pending[future]["product_id"],"error":str(e)})
            print("WEBP_ERROR "+json.dumps(errors[-1]),flush=True)
def stats(group):
    total=sum(r["jpeg_bytes"] for r in group)
    candidate=sum((r["accepted"] or {"bytes":r["jpeg_bytes"]})["bytes"] for r in group)
    return {"count":len(group),"accepted":sum(r["accepted"] is not None for r in group),"original_bytes":total,"candidate_bytes":candidate,"saved_bytes":total-candidate,"reduction_pct":round(100*(1-candidate/total),2) if total else 0}
summary={"expected":len(manifest),"errors":len(errors),"all":stats(results),"main":stats([r for r in results if r["in_main"]]),"separate":stats([r for r in results if not r["in_main"]]),"writes":0,"dimensions_preserved":True}
print("WEBP_SUMMARY "+json.dumps(summary),flush=True)
if errors: raise SystemExit("Incomplete audit; do not use as full-catalog result")
