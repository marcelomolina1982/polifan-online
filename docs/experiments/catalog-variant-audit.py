"""Read-only experiment: bounded downloads of 6 existing public catalog photos.
No credentials, no uploads, no modifications to original files.
Only aggregate measurements and a local comparison sheet in CI artifacts."""
import io,json,math,urllib.request,urllib.parse
from pathlib import Path
from PIL import Image,ImageOps,ImageChops,ImageStat,ImageDraw
ROOT="https://eftksimpkkvmyfurwqii.supabase.co/functions/v1/catalog-image"
IDS=["lapiz-labial-mt0ytgep","vampiro-mubtlamh","mantecol-clasico-111gr-mvzcpv9p","yummy-dientes-mvzaun0c","billiken-gomitas-yogurt-mwo502xd","mogul-frutillas-y-crema-mwo4ry00"]
OUT=Path("catalog-variant-report");OUT.mkdir(exist_ok=True)
Image.MAX_IMAGE_PIXELS=20_000_000
sheet=Image.new("RGB",(1080,len(IDS)*286),"white")
draw=ImageDraw.Draw(sheet)
results=[]
def contained(img,maxside):
    ref=img.copy()
    ref.thumbnail((maxside,maxside),Image.Resampling.LANCZOS)
    return ref
def encode(ref,quality):
    b=io.BytesIO();ref.save(b,"WEBP",quality=quality,method=6)
    return b.getvalue()
def psnr(ref,variant):
    diff=ImageChops.difference(ref,variant)
    mse=sum(ImageStat.Stat(diff).rms[i]**2 for i in range(3))/3
    return round(10*math.log10(255**2/mse),2) if mse else 99.0
for i,pid in enumerate(IDS):
    url=ROOT+"?"+urllib.parse.urlencode({"id":pid})
    req=urllib.request.Request(url,headers={"User-Agent":"PolifanCatalogVariantAudit/1.0","Accept":"image/jpeg,image/webp"})
    with urllib.request.urlopen(req,timeout=20) as resp:
        assert resp.status==200
        raw=resp.read(2_000_001)
        assert len(raw)<=2_000_000
    with Image.open(io.BytesIO(raw)) as opened:
        assert opened.format=="JPEG"
        original=ImageOps.exif_transpose(opened).convert("RGB")
    row={"product":pid,"source_bytes":len(raw),"source_dimensions":list(original.size),"variants":[]}
    preview=[("Original",original)]
    for maxside,quality in [(480,82),(800,86),(1200,90)]:
        ref=contained(original,maxside)
        data=encode(ref,quality)
        with Image.open(io.BytesIO(data)) as opened:
            decoded=opened.convert("RGB")
        assert decoded.size==ref.size
        assert max(decoded.size)<=maxside
        assert abs(decoded.width/decoded.height-original.width/original.height)<0.01*max(1,original.width/original.height)
        score=psnr(ref,decoded)
        row["variants"].append({"max_side":maxside,"quality":quality,"bytes":len(data),"dimensions":list(decoded.size),"psnr_db":score,"reduction_pct":round(100*(1-len(data)/len(raw)),2)})
        preview.append((f"{maxside}px Q{quality} / {len(data)//1024} KiB",decoded))
    for j,(label,img) in enumerate(preview):
        thumb=contained(img,250); x=j*270+(270-thumb.width)//2;y=i*286
        sheet.paste(thumb,(x,y+26));draw.text((j*270+9,y+6),label,fill="#202020")
    results.append(row)
    print(json.dumps(row,ensure_ascii=True),flush=True)
summary={"samples":len(results),"original_bytes":sum(x["source_bytes"] for x in results),"variants":[]}
for n in range(3):
    v=[x["variants"][n] for x in results];size=sum(x["bytes"] for x in v)
    summary["variants"].append({"max_side":v[0]["max_side"],"quality":v[0]["quality"],"total_bytes":size,"reduction_pct":round(100*(1-size/summary["original_bytes"]),2),"min_psnr_db":min(x["psnr_db"] for x in v)})
(OUT/"measurements.json").write_text(json.dumps({"summary":summary,"samples":results},indent=2))
sheet.save(OUT/"comparison.jpg",quality=93)
print("SUMMARY",json.dumps(summary),flush=True)
