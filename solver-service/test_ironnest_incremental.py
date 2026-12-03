"""Validate certified 10->11 staging insertion against the REAL dense checker.

All geometry is synthetic. No customer data or order records are used.
"""
from shapely.geometry import box
import ironnest_benchmark_app as motor
from ironnest_incremental import try_extend_one_complete_kit

def synthetic_kit(i,w=60,h=60):
    return {"kitId":f"kit-{i}","figure":f"Demo {i}","parts":[
        {"kitId":f"kit-{i}","instanceId":f"kit-{i}-p{j}",
         "name":f"Demo {i} part {j}","geom":box(0,0,w,h),"allowRotate":True}
        for j in range(2)
    ]}

kits=[synthetic_kit(i) for i in range(10)]
seed=[]
for i,kit in enumerate(kits):
    for j,part in enumerate(kit["parts"]):
        idx=2*i+j
        seed.append({"instanceId":part["instanceId"],"kitId":kit["kitId"],
                     "name":part["instanceId"],
                     "xCm":(5+70*(idx%10))/10,
                     "yCm":(5+70*(idx//10))/10,"angle":0})
base_check,base_rows=motor.br._validate_layout(kits,seed)
assert base_check["ok"] and len(base_rows)==20,base_check
newkit=synthetic_kit(10,w=42,h=48)
full=kits+[newkit]
placed,reason=try_extend_one_complete_kit(
    full,seed,validate=motor.br._validate_layout,wall_seconds=12.0)
assert placed and len(placed)==22,(reason,placed)
cert,rows=motor.br._validate_layout(full,placed)
assert cert["ok"] and len(rows)==22 and cert["minimumMeasuredGapMm"]>=3,cert
assert placed[:20]==seed,"Existing 20 certified piece placements must never move"
assert len({p["instanceId"] for p in placed})==22
assert {p["instanceId"] for p in placed[-2:]}=={"kit-10-p0","kit-10-p1"}
print("OK: seed 10 complete synthetic kits plus both parts of kit 11 certified >=3 mm")

wrong,reason=try_extend_one_complete_kit(full,seed[:-1],validate=motor.br._validate_layout)
assert wrong is None and "incompleta" in reason.lower(),reason
dupe,reason=try_extend_one_complete_kit(full,seed[:1]+seed[:1]+seed[2:],
                                        validate=motor.br._validate_layout)
assert dupe is None and "duplicados" in reason.lower(),reason
overlap=[dict(p) for p in seed]
overlap[1]["xCm"]=overlap[0]["xCm"]
overlap[1]["yCm"]=overlap[0]["yCm"]
bad,reason=try_extend_one_complete_kit(full,overlap,validate=motor.br._validate_layout)
assert bad is None and "certificaci" in reason.lower(),reason
print("OK: missing, duplicated or overlapping seed never accepted")

svg=('<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="60mm" '
     'viewBox="0 0 60 60"><path d="M0 0 L60 0 L60 60 L0 60 Z"/></svg>')
api_kits=[]
for i in range(11):
    w,h=(4.2,4.8) if i==10 else (6,6)
    api_kits.append({"kitId":f"kit-{i}","figure":f"Demo {i}","parts":[
       {"kitId":f"kit-{i}","instanceId":f"kit-{i}-p{j}",
        "svgText":svg,"sourceWidthCm":w,"sourceHeightCm":h,"allowRotate":True}
       for j in range(2)]})
payload={"optimizationMode":"fast","incrementalOnly":True,
         "incumbentPlacements":seed,"kits":api_kits}
result,status=motor._execute_industrial(payload,"synthetic-increment-10-to-11")
assert status==200 and result["ok"],(status,result)
assert result["kitCount"]==11
assert result["pieceCount"]==result["placedCount"]==len(result["placements"])==22
assert result["layoutValidation"]["ok"]
assert result["layoutValidation"]["minimumMeasuredGapMm"]>=3
assert {p["instanceId"] for p in result["placements"]}=={
   part["instanceId"] for kit in api_kits for part in kit["parts"]}
print("OK: the real Flask industrial handler returned certified 11/11 complete kits")
