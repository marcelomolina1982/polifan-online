"""Verify the existing CI artifact, prepare a guarded import plan; do not connect to production."""
import hashlib,json,re,io
from pathlib import Path
from PIL import Image
source=json.loads(Path("docs/experiments/catalog-variant-source-manifest.json").read_text())
root=Path("catalog-variants-batch")
rows=json.loads((root/"manifest.json").read_text())
expected={r["product_id"]:r for r in source}
assert len(rows)==len(expected)==167
assert {r["product_id"] for r in rows}==set(expected)
out=Path("catalog-verified-import")
out.mkdir(exist_ok=True)
seen=set();count=0;total=0
for row in rows:
    pid=row["product_id"];s=expected[pid]
    assert "error" not in row and row["source_sha256"]==s["source_sha256"] and row["bytes"]==s["bytes"]
    assert re.fullmatch(r"[a-f0-9]{64}",row["source_sha256"])
    assert sorted(v["size"] for v in row["variants"])==[480,800]
    for v in row["variants"]:
        if v["status"]=="original_fallback":
            assert v["delivery_bytes"]==s["bytes"]
            continue
        assert v["status"]=="generated"
        size=v["size"];digest=v["variant_sha256"]
        path="webp/"+hashlib.sha256(pid.encode()).hexdigest()[:24]+f"-{size}.webp"
        assert path==v["file"] and path not in seen
        seen.add(path)
        blob=(root/path).read_bytes()
        assert 16<=len(blob)<min(s["bytes"],500001)
        assert len(blob)==v["delivery_bytes"]
        assert hashlib.sha256(blob).hexdigest()==digest
        assert v["version"]=="h-"+s["source_sha256"]+"-"+digest
        with Image.open(io.BytesIO(blob)) as im:
            im.load()
            assert im.format=="WEBP" and im.size==(v["width"],v["height"])
            assert max(im.size)<=size
        # A later operator may execute each guarded SQL file, only after installing
        # the reviewed private schema. The writer rechecks the live source hash
        # while holding a row lock. No credentials and no original mutations.
        quote=lambda t:"'"+t.replace("'","''")+"'"
        args=",".join([quote(pid),str(size),quote(s["source_sha256"]),"decode("+quote(blob.hex())+",'hex')",str(v["width"]),str(v["height"])])
        sql="BEGIN;\nSET LOCAL lock_timeout='3s';\nSET LOCAL statement_timeout='15s';\nDO $import$ BEGIN\n IF NOT polifan_variant_private.publish_variant("+args+") THEN RAISE EXCEPTION 'Original changed; regenerate variant'; END IF;\nEND $import$;\nCOMMIT;\n"
        (out/(Path(path).stem+".sql")).write_text(sql)
        count+=1;total+=len(blob)
assert count==180 and total==9791214
assert seen=={"webp/"+f.name for f in (root/"webp").glob("*.webp")}
summary={"verified_sources":len(rows),"verified_variants":count,"variant_binary_bytes":total,"production_writes":0}
(out/"summary.json").write_text(json.dumps(summary,indent=2))
print("VERIFIED",json.dumps(summary))
