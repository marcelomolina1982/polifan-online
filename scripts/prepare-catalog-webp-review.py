"""Prepare review and original backup. No DB writes, no deployment, no credentials."""
import io,json,math,hashlib,base64,urllib.request,urllib.parse,html,concurrent.futures
from pathlib import Path
from PIL import Image,ImageOps,ImageChops,ImageStat
root=Path("webp-review")
(root/"originales").mkdir(parents=True,exist_ok=True)
(root/"optimizadas").mkdir(exist_ok=True)
rows=json.loads(Path("scripts/catalog-webp-approved.json").read_text())
assert len(rows)==61
BASE="https://tu-vida-en-tinta-catalogo-v2.vercel.app/api/catalog-image/"
def process(r):
    pid=r["product_id"]
    if not pid or not all(c.isalnum() or c in "_-" for c in pid): raise ValueError("Invalid id")
    url=BASE+urllib.parse.quote(pid,safe="")+"?v="+str(r["version"])
    with urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"PolifanCatalogReview/1.0"}),timeout=30) as resp:
        raw=resp.read(2_000_000)
    assert len(raw)==r["original_bytes"],pid
    assert hashlib.md5(b"data:image/jpeg;base64,"+base64.b64encode(raw)).hexdigest()==r["original_hash"],pid
    src=ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert("RGB")
    assert src.size==(r["width"],r["height"]),pid
    out=io.BytesIO()
    src.save(out,format="WEBP",quality=r["quality"],method=6)
    candidate=out.getvalue()
    decoded=Image.open(io.BytesIO(candidate)).convert("RGB")
    assert decoded.size==src.size
    mse=sum(x*x for x in ImageStat.Stat(ImageChops.difference(src,decoded)).rms)/3
    psnr=99 if mse==0 else 10*math.log10(255**2/mse)
    assert psnr>=40 and len(candidate)<=len(raw)*.8,pid
    assert len(candidate)==r["expected_webp_bytes"],pid
    (root/"originales"/(pid+".jpg")).write_bytes(raw)
    (root/"optimizadas"/(pid+".webp")).write_bytes(candidate)
    return {**r,"webp_bytes":len(candidate),"original_sha256":hashlib.sha256(raw).hexdigest(),"webp_sha256":hashlib.sha256(candidate).hexdigest(),"psnr_db":round(psnr,2),"saving_pct":round(100*(1-len(candidate)/len(raw)),2)}
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
    records=list(pool.map(process,rows))
assert len(records)==61
(root/"manifest.json").write_text(json.dumps(records,ensure_ascii=False,indent=2),encoding="utf-8")
def card(r):
    pid=html.escape(r["product_id"])
    return f'<article><h2>{pid}</h2><p>{r["width"]} × {r["height"]} px · {r["saving_pct"]}% menos · PSNR {r["psnr_db"]} dB</p><section><figure><a href="originales/{pid}.jpg"><img loading="lazy" src="originales/{pid}.jpg"></a><figcaption>Original JPEG · {r["original_bytes"]/1000:.1f} KB</figcaption></figure><figure><a href="optimizadas/{pid}.webp"><img loading="lazy" src="optimizadas/{pid}.webp"></a><figcaption>WebP · {r["webp_bytes"]/1000:.1f} KB</figcaption></figure></section></article>'
original=sum(r["original_bytes"] for r in records)
new=sum(r["webp_bytes"] for r in records)
page='<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tu Vida en Tinta | Comparación WebP</title><style>body{font:16px system-ui,sans-serif;color:#17252b;background:#f1f5f4;margin:24px auto;max-width:1100px;padding:0 16px}article{background:white;padding:20px;margin:16px 0;border-radius:12px}h2{font-size:18px;overflow-wrap:anywhere}section{display:grid;grid-template-columns:1fr 1fr;gap:16px}figure{margin:0;text-align:center}img{width:100%;height:360px;object-fit:contain;background:#fafafa}figcaption{margin:10px 0}a{color:#11634e}@media(max-width:600px){img{height:220px}article{padding:12px}}</style><h1>Tu Vida en Tinta · Comparación de imágenes</h1><p>61 fotos seleccionadas. Abrí cualquiera de las dos imágenes para verla a tamaño completo. Ninguna foto del catálogo fue reemplazada.</p>'+f'<p>Peso original: {original/1e6:.2f} MB · WebP: {new/1e6:.2f} MB · Ahorro: {(original-new)/1e6:.2f} MB</p>'+''.join(card(r) for r in records)
(root/"comparacion.html").write_text(page,encoding="utf-8")
(root/"LEEME.txt").write_text("Respaldo de los 61 JPEG originales seleccionados. Conservá una copia local del ZIP antes de autorizar cambios. Abrí comparacion.html después de extraer todo el ZIP. manifest.json contiene hashes de los originales y candidatos. No se modificaron los productos ni Supabase.\n",encoding="utf-8")
print("WEBP_REVIEW_READY "+json.dumps({"count":len(records),"original_bytes":original,"optimized_bytes":new,"originals_preserved":True,"writes":0}),flush=True)
