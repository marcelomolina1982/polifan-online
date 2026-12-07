"""Export exact public catalog photos. Read only, no database credentials."""
import json,hashlib,urllib.request,urllib.parse,concurrent.futures,zipfile
from pathlib import Path
from PIL import Image
root=Path("r2-export")
photos=root/"fotos"
photos.mkdir(parents=True,exist_ok=True)
rows=json.loads(Path("scripts/r2-export-manifest.json").read_text())
assert len(rows)==168
base="https://tu-vida-en-tinta-catalogo-v2.vercel.app/api/catalog-image/"
def fetch(r):
    pid=r["product_id"]
    url=base+urllib.parse.quote(pid,safe="")+"?v="+str(r["version"])
    with urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"PolifanR2VerifiedMigration/1.0"}),timeout=35) as resp:
        assert resp.headers.get_content_type()=="image/"+r["format"],pid
        raw=resp.read(int(r["bytes"])+1)
    assert len(raw)==int(r["bytes"]),pid
    assert hashlib.sha256(raw).hexdigest()==r["sha256"],pid
    from io import BytesIO
    with Image.open(BytesIO(raw)) as im:
        assert im.format.lower()==r["format"],pid
        width,height=im.size
        im.verify()
    (photos/r["filename"]).write_bytes(raw)
    return {**r,"width":width,"height":height,"url":"https://polifan-fotos.marcelo-molina1982.workers.dev/"+r["filename"]}
results=[]
errors=[]
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
    futures={pool.submit(fetch,r):r for r in rows}
    for f in concurrent.futures.as_completed(futures):
        try:
            result=f.result()
            results.append(result)
        except Exception as e:
            errors.append({"id":futures[f]["product_id"],"error":str(e)})
            print("R2_EXPORT_ERROR "+json.dumps(errors[-1]),flush=True)
if errors or len(results)!=168: raise SystemExit("Export incomplete; no ZIP published")
results.sort(key=lambda x:x["product_id"])
(root/"manifest.json").write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding="utf-8")
(root/"LEEME.txt").write_text("POLIFAN - MIGRACION A CLOUDFLARE R2\n\nExtrae el ZIP. Abre la carpeta fotos, selecciona todos sus archivos (Ctrl+A) y arrastralos al recuadro de carga de Objetos en el bucket polifan-imagenes. No subas la carpeta fotos como carpeta: los archivos deben quedar en la raiz del bucket. No subas este LEEME ni manifest.json. No cambies los nombres. Cada foto conserva exactamente sus bytes originales. No se ha cambiado Supabase ni la aplicacion.\n",encoding="utf-8")
with zipfile.ZipFile("polifan-imagenes-r2.zip","w",compression=zipfile.ZIP_STORED) as z:
    for path in sorted(root.rglob("*")):
        if path.is_file(): z.write(path,path.relative_to(root))
with zipfile.ZipFile("polifan-imagenes-r2.zip") as z:
    assert z.testzip() is None
    for r in results: assert hashlib.sha256(z.read("fotos/"+r["filename"])).hexdigest()==r["sha256"]
print("R2_EXPORT_READY "+json.dumps({"count":len(results),"bytes":sum(r["bytes"] for r in results),"formats":{f:sum(r["format"]==f for r in results) for f in set(r["format"] for r in results)},"all_hashes_verified":True,"writes_to_database":0}),flush=True)
