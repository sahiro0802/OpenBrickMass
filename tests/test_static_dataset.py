import gzip
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from urllib.error import HTTPError
from scripts import publish_dataset as p

E="a"*32
V1=E+":1"
V2=E+":2"
def row(i,grams=2):
    return dict(id=str(i),part_id="fixture",color="Red",variant="",material="",quantity=1,total_g=grams,
                resolution_g=.01,weight_g=grams,confidence=1,created_at="2026-01-01")
def up(i,grams=2): return {"op":"upsert","measurement":row(i,grams)}
def delete(i): return {"op":"delete","id":str(i)}
def env(version,**extra): return {"schema_version":1,"license":"CC0-1.0","version":version,**extra}

class Fake:
    def __init__(self,version,changes,previous=None):
        self.version=version
        self.changes=changes
        self.previous=previous
        self.calls=[]
    def api(self,path,query=None):
        self.calls.append((path,query))
        if path.endswith("/version"): return env(self.version)
        if query.get("target")!=self.version: raise AssertionError("wrong target")
        start=int(query.get("cursor","0"))
        result=self.changes[start:start+200]
        after=start+len(result)
        return env(self.version,since=query.get("since"),changes=result,next_cursor=str(after) if after<len(self.changes) else None)
    def static(self,path):
        if self.previous is None: raise HTTPError("https://example.test",404,"missing",{},None)
        return (self.previous/path).read_bytes()

class StaticTest(unittest.TestCase):
    def test_bootstrap_incremental_and_tombstones(self):
        with tempfile.TemporaryDirectory() as tmp:
            a=Path(tmp)/"a"; b=Path(tmp)/"b"
            assert p.publish(Fake(V1,[up(1),up(2)]),a,True)
            out=json.loads((a/"manifest.json").read_bytes())
            self.assertIsNone(out["delta"])
            client=Fake(V2,[delete(1),up(2,3),up(3)],a)
            assert p.publish(client,b)
            manifest=json.loads((b/"manifest.json").read_bytes())
            self.assertEqual(manifest["delta"]["since"],V1)
            _,rows=p.read_previous(Fake(V2,[],b),manifest)
            self.assertEqual(rows,{"2":row(2,3),"3":row(3)})
            name=manifest["delta"]["files"][0]["file"]
            delta=json.loads(gzip.decompress((b/name).read_bytes()))
            self.assertIn(delete(1),delta["changes"])
            self.assertEqual(hashlib.sha256((b/name).read_bytes()).hexdigest(),name[:64])
    def test_no_change_no_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            a=Path(tmp)/"a"; b=Path(tmp)/"b"
            p.publish(Fake(V1,[up(1)]),a,True)
            client=Fake(V1,[],a)
            self.assertFalse(p.publish(client,b))
            self.assertFalse(b.exists())
            self.assertEqual(len(client.calls),1)
    def test_private_field_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            change=up(1);change["measurement"]["nickname"]="PRIVATE"
            path=Path(tmp)/"out"
            with self.assertRaises(ValueError): p.publish(Fake(V1,[change]),path,True)
            self.assertFalse(path.exists())
    def test_corrupt_asset_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            a=Path(tmp)/"a"; b=Path(tmp)/"b"
            p.publish(Fake(V1,[up(1)]),a,True)
            manifest=json.loads((a/"manifest.json").read_bytes())
            (a/manifest["full"][0]["file"]).write_bytes(b"corrupt")
            with self.assertRaises(ValueError): p.publish(Fake(V2,[up(2)],a),b)
            self.assertFalse(b.exists())
    def test_10000_rows_chunked_and_paginated(self):
        with tempfile.TemporaryDirectory() as tmp:
            a=Path(tmp)/"a"
            client=Fake(V1,[up(i) for i in range(10000)])
            self.assertTrue(p.publish(client,a,True))
            manifest=json.loads((a/"manifest.json").read_bytes())
            self.assertEqual(len(manifest["full"]),5)
            self.assertEqual(len(client.calls),52)
            _,rows=p.read_previous(Fake(V1,[],a),manifest)
            self.assertEqual(len(rows),10000)
            print("Synthetic static release: 10,000 rows, 5 chunks, compressed bytes =",sum(x["bytes"] for x in manifest["full"]))
    def test_change_during_publish(self):
        class Changing(Fake):
            def api(self,path,query=None):
                if path.endswith("/version") and self.calls: return env(V2)
                return super().api(path,query)
        with tempfile.TemporaryDirectory() as tmp:
            out=Path(tmp)/"out"
            with self.assertRaises(ValueError): p.publish(Changing(V1,[up(1)]),out,True)
            self.assertFalse(out.exists())

if __name__=="__main__": unittest.main()
