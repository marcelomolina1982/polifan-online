"""Read-only sample of public catalog JPEGs. No database credentials or writes."""
import io, json, math, statistics, urllib.request, urllib.parse
from PIL import Image, ImageChops, ImageStat, ImageOps
BASE="https://tu-vida-en-tinta-catalogo-v2.vercel.app/api/catalog-image/"
SAMPLES=[("infinito-mama-mscox2rs",1789178352),("arg-3-estrellas-mt0yna09",1789178352),("feliz-dia-msp8w8yd",1789178352),("yummy-sapito-mwo4ozkl",1795127723),("mogul-frutillas-y-crema-mwo4ry00",1795127862)]
results=[]
for product,version in SAMPLES:
    url=BASE+urllib.parse.quote(product,safe="")+"?v="+str(version)
    with urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"PolifanCatalogReadOnlyQualityCheck/1.0"}),timeout=20) as response:
        if response.headers.get_content_type()!="image/jpeg":
            raise ValueError("Expected JPEG: "+product)
        raw=response.read(2_000_000)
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
    # Full dimensions, strict fidelity and meaningful savings.
    accepted=[a for a in alternatives if a["psnr_db"]>=40 and a["reduction_pct"]>=20]
    choice=max(accepted,key=lambda x:x["quality"],default=None)
    result={"product":product,"width":image.width,"height":image.height,"jpeg_bytes":len(raw),"alternatives":alternatives,"accepted":choice}
    results.append(result)
    print("WEBP_SAMPLE "+json.dumps(result),flush=True)
total=sum(r["jpeg_bytes"] for r in results)
new=sum((r["accepted"] or {"bytes":r["jpeg_bytes"]})["bytes"] for r in results)
print("WEBP_SUMMARY "+json.dumps({"samples":len(results),"accepted":sum(r["accepted"] is not None for r in results),"original_bytes":total,"candidate_bytes":new,"reduction_pct":round(100*(1-new/total),2),"dimensions_preserved":True,"writes":0}),flush=True)
