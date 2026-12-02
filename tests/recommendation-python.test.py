import unittest, subprocess, sys, json, base64
from pathlib import Path
SCRIPT=Path(__file__).resolve().parents[1]/"scripts"/"recommendation-engine.py"
def run(payload):
    response=subprocess.run([sys.executable,str(SCRIPT)],input=json.dumps(payload),capture_output=True,text=True)
    if response.returncode: raise AssertionError(response.stderr)
    return json.loads(response.stdout)
class RecommendationEngine(unittest.TestCase):
    def test_chronological_validation_and_safe_reload(self):
        events=[{"userId":f"u{u}","itemId":f"i{(u+t)%6}","at":f"2026-10-{t+1:02}T00:00:00Z"} for t in range(8) for u in range(4)]
        events.append({"userId":"cold","itemId":"novel","at":"2026-10-09T00:00:00Z"})
        out=run({"action":"train","events":events,"items":[f"i{x}" for x in range(6)]+["novel"],"users":["u0","cold"]})
        self.assertGreater(len(base64.b64decode(out["artifact"]["weights"])),100)
        m=out["metrics"]
        self.assertLess(m["trainThrough"],m["validationFrom"])
        for k in ["recallAtK","ndcgAtK","coverage","popularFallbackRate"]: self.assertTrue(0<=m[k]<=1)
        self.assertGreater(m["popularFallbackRate"],0)
        restored=run({"action":"score","artifact":out["artifact"],"items":[f"i{x}" for x in range(6)]+["novel"],"users":["u0","cold","unknown"]})
        self.assertEqual(restored["ranks"]["u0"],out["ranks"]["u0"])
        self.assertNotIn("unknown",restored["ranks"])
    def test_opposite_observed_preferences_produce_different_rankings(self):
        items = [group + str(i) for group in ("A", "B") for i in range(6)]
        users = [f"member{u}" for u in range(20)]
        events = [{"userId": users[u], "itemId": ("A" if u<10 else "B")+str((u+t)%6),
                   "at": f"2026-10-{t+1:02}T00:00:00Z"} for t in range(20) for u in range(20)]
        out = run({"action":"train","events":events,"items":items,"users":users})
        hits = [sum(v.startswith("A" if u<10 else "B") for v in out["ranks"][name][:3]) for u,name in enumerate(users)]
        self.assertGreater(sum(hits), len(users)*2)
        self.assertNotEqual(out["ranks"][users[0]], out["ranks"][users[-1]])
        self.assertEqual(out["metrics"]["validationUsers"], 20)

if __name__=="__main__": unittest.main()
