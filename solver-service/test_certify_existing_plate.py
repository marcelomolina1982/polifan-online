"""No customer files: exercising the official offline plate certifier."""
from xml.etree import ElementTree as ET
from certify_existing_plate import validate_placed_svg

NS="http://www.w3.org/2000/svg"
def svg(poses):
    root=ET.Element(f"{{{NS}}}svg",{"width":"1230mm","height":"580mm","viewBox":"0 0 1230 580"})
    for kid,part,x,y in poses:
        group=ET.SubElement(root,f"{{{NS}}}g",{
            "data-kit":kid,"data-instance":f"{kid}-p{part}",
            "transform":f"translate({x} {y}) rotate(0)"
        })
        nested=ET.SubElement(group,f"{{{NS}}}g",{"transform":"scale(1 1)"})
        ET.SubElement(nested,f"{{{NS}}}path",{"d":"M0 0 L60 0 L60 60 L0 60 Z"})
    return ET.tostring(root,encoding='utf-8')

positions=[("kit1",0,10,10),("kit1",1,90,10),
           ("kit2",0,170,10),("kit2",1,250,10)]
good=validate_placed_svg(svg(positions),expect_kits=2)
assert good["ok"] and good["pieces"]==4,good
assert good["minimumMeasuredGapMm"]>=3,good
assert good["minimumBorderMm"]>=9.9,good
assert good["certificate"]=="IRONNEST_OFFICIAL_GEOMETRY_FUNCTIONS"
assert good["readyForCutting"] is False

missing=validate_placed_svg(svg(positions[:3]),expect_kits=2)
assert not missing["ok"] and missing["errors"],missing

collision=validate_placed_svg(svg(positions[:1]+[("kit1",1,50,10)]+positions[2:]),expect_kits=2)
assert not collision["ok"] and collision["gapViolations"],collision

outside=validate_placed_svg(svg(positions[:3]+[("kit2",1,1200,10)]),expect_kits=2)
assert not outside["ok"] and outside["strictOutsidePlate"],outside

duplicate=validate_placed_svg(svg(positions+[positions[0]]),expect_kits=2)
assert not duplicate["ok"] and duplicate["errors"],duplicate

print("OK: official geometry validates complete tagged SVG and rejects partial, duplicate, collision, and offboard plates")
