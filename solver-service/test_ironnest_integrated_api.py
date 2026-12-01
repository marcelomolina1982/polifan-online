"""End-to-end API contract test, all data synthetic and no production writes.

Exercises POST /ironnest/solve-start followed by GET /ironnest/solve-status,
with ten complete kits (twenty parts). The API must report the exact
identifiers the JavaScript client expects and certify >=3mm clearance.
"""
import time
from collections import Counter
from ironnest_benchmark_app import app

SVG = ('<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="60mm" '
       'viewBox="0 0 60 60"><rect width="60" height="60" /></svg>')
kits = [
    {
        "kitId": f"demo-{k}",
        "figure": f"Synthetic {k}",
        "parts": [
            {
                "kitId": f"demo-{k}",
                "instanceId": f"demo-{k}-part-{p}",
                "svgText": SVG,
                "sourceWidthCm": 6,
                "sourceHeightCm": 6,
                "allowRotate": True,
            } for p in range(2)
        ],
    } for k in range(10)
]
expected = {p["instanceId"]: k["kitId"] for k in kits for p in k["parts"]}

def main():
    with app.test_client() as client:
        started = client.post("/ironnest/solve-start", json={
            "optimizationMode": "fast", "kits": kits
        })
        assert started.status_code == 202, (started.status_code, started.json)
        job_id = started.json.get("jobId")
        assert job_id, started.json
        deadline = time.monotonic() + 35
        while True:
            res = client.get("/ironnest/solve-status", query_string={"id": job_id})
            assert res.status_code in (200, 202), (res.status_code, res.json)
            if res.status_code == 200:
                break
            assert time.monotonic() < deadline, "Synthetic API run timed out"
            time.sleep(0.12)
        body = res.json
        assert body.get("ok") is True, body
        assert body.get("status") == "done", body
        result = body["result"]
        assert result.get("ok") and result["optimizationMode"] == "fast", result
        placements = result["placements"]
        assert len(placements) == len(expected) == 20, result
        assert Counter(p["instanceId"] for p in placements) == Counter(expected.keys()), result
        assert all(expected[p["instanceId"]] == p["kitId"] for p in placements)
        cert = result["layoutValidation"]
        assert cert["ok"] is True and cert["checkedPieces"] == 20, cert
        assert cert.get("minimumMeasuredGapMm", 0) >= 3, cert
        assert not cert.get("outsidePlate") and not cert.get("gapViolations"), cert
        assert result["workspaceMm"] == [1230.0, 580.0], result
        print("OK: POST+poll returns 10 complete kits, 20 unique parts, actual >=3mm gap and valid 1230x580mm board")

if __name__ == "__main__":
    main()
