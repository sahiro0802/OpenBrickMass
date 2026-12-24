"""Build a static-only Pages release. No credentials/data persisted outside output.
Network access is only to the two fixed public origins; redirects are denied.
"""
import argparse
import gzip
import hashlib
import json
import math
import os
from pathlib import Path
import re
import time
from urllib.parse import urlencode
from urllib.request import Request, build_opener, HTTPRedirectHandler
from urllib.error import HTTPError

API = "https://openbrickmass.pages.dev/api/v1"
STATIC = "https://openbrickmass-data.pages.dev"
MAX_ROWS = 200_000
CHUNK = 2000
MAX_BYTES = 8 * 1024 * 1024
VERSION = re.compile(r"[a-f0-9]{32}:(0|[1-9][0-9]*)\Z")
FILE = re.compile(r"[a-f0-9]{64}\.json\.gz\Z")
FIELDS = {"id","part_id","color","variant","material","quantity","total_g","resolution_g",
          "weight_g","confidence","created_at"}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def valid_version(value):
    if not isinstance(value,str) or not VERSION.fullmatch(value) or int(value.split(":")[1]) > 2**53-1:
        raise ValueError("Invalid dataset version")
    return value


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",",":"), allow_nan=False).encode()


def measurement(row):
    if not isinstance(row,dict) or set(row) != FIELDS:
        raise ValueError("Unexpected measurement fields")
    for key in ("id","part_id","color","variant","material","created_at"):
        if not isinstance(row[key],str) or len(row[key]) > 128:
            raise ValueError("Invalid measurement text")
    if not row["id"] or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}",row["part_id"]):
        raise ValueError("Invalid measurement identifier")
    for key in ("quantity","confidence"):
        if type(row[key]) is not int or row[key] < 1:
            raise ValueError("Invalid integer")
    if row["confidence"] > 4 or row["quantity"] > 100000:
        raise ValueError("Invalid measurement metadata")
    for key in ("total_g","resolution_g","weight_g"):
        x=row[key]
        if type(x) not in (int,float) or not math.isfinite(x) or x <= 0:
            raise ValueError("Invalid weight")
    if not math.isclose(row["weight_g"],row["total_g"]/row["quantity"],abs_tol=5.1e-9,rel_tol=1e-10):
        raise ValueError("Inconsistent weight")
    return row


class Client:
    def __init__(self,key):
        self.key=key
        self.opener=build_opener(NoRedirect())
    def fetch(self,url,api=False):
        headers={"Accept":"application/json","Cache-Control":"no-cache",
                 "User-Agent":"OpenBrickMass-Static-Publisher/1.0 (+https://github.com/sahiro0802/OpenBrickMass)"}
        if api:
            if not url.startswith(API+"/"):
                raise ValueError("Unapproved API origin")
            # Remain below 120/min and avoid loading the free-tier API at once.
            time.sleep(1.2)
            headers["X-OBM-API-Key"]=self.key
        elif not url.startswith(STATIC+"/"):
            raise ValueError("Unapproved static origin")
        with self.opener.open(Request(url,headers=headers),timeout=30) as response:
            data=response.read(MAX_BYTES+1)
            if len(data)>MAX_BYTES:
                raise ValueError("Response too large")
            return data
    def api(self,path,query=None):
        return json.loads(self.fetch(API+path+("?" + urlencode(query) if query else ""),True))
    def static(self,path):
        return self.fetch(STATIC+"/"+path)


def envelope(obj,version):
    if obj.get("schema_version")!=1 or obj.get("license")!="CC0-1.0" or obj.get("version")!=version:
        raise ValueError("Unexpected schema, license or version")


def read_previous(client,manifest):
    version=valid_version(manifest["version"])
    envelope(manifest,version)
    rows={}
    files=manifest["full"]
    if not isinstance(files,list) or not 1<=len(files)<=MAX_ROWS//CHUNK+1:
        raise ValueError("Invalid file count")
    for item in files:
        name=item["file"]
        if not FILE.fullmatch(name):
            raise ValueError("Invalid asset name")
        compressed=client.static(name)
        if len(compressed)!=item["bytes"] or hashlib.sha256(compressed).hexdigest()!=name[:64]:
            raise ValueError("Static asset integrity check failed")
        # Bounded decompression protects the publisher from oversized data.
        import io
        with gzip.GzipFile(fileobj=io.BytesIO(compressed)) as stream:
            raw=stream.read(MAX_BYTES+1)
        if len(raw)>MAX_BYTES:
            raise ValueError("Decompressed asset too large")
        obj=json.loads(raw)
        envelope(obj,version)
        if set(obj)!={"schema_version","license","version","measurements"} or len(obj["measurements"])>CHUNK:
            raise ValueError("Invalid snapshot")
        for row in obj["measurements"]:
            row=measurement(row)
            if row["id"] in rows or len(rows)>=MAX_ROWS:
                raise ValueError("Duplicate or excessive measurements")
            rows[row["id"]]=row
    return version,rows


def fetch_changes(client,target,since,baseline):
    result=dict(baseline)
    delta={}
    cursor=None
    seen=set()
    for _ in range(MAX_ROWS//200+2):
        query={"target":target,"limit":200}
        if since is not None: query["since"]=since
        if cursor is not None: query["cursor"]=cursor
        page=client.api("/dataset/changes",query)
        envelope(page,target)
        if page["since"]!=since or len(page["changes"])>200:
            raise ValueError("Unexpected page")
        for change in page["changes"]:
            if change["op"]=="upsert" and set(change)=={"op","measurement"}:
                row=measurement(change["measurement"])
                ident=row["id"]
                result[ident]=row
            elif change["op"]=="delete" and set(change)=={"op","id"} and isinstance(change["id"],str) and 0<len(change["id"])<=128:
                ident=change["id"]
                result.pop(ident,None)
            else:
                raise ValueError("Invalid change")
            if ident in delta:
                raise ValueError("Repeated change ID")
            delta[ident]=change
            if len(result)>MAX_ROWS or len(delta)>MAX_ROWS:
                raise ValueError("Dataset exceeds publisher safety bound")
        cursor=page["next_cursor"]
        if cursor is None:
            return result,delta
        if not isinstance(cursor,str) or not cursor or len(cursor)>256 or cursor in seen:
            raise ValueError("Invalid pagination cursor")
        seen.add(cursor)
    raise ValueError("Too many pages")


def write_release(out,target,rows,since,delta):
    out=Path(out)
    # A release is constructed only into a fresh directory, never over a live deployment.
    out.mkdir(parents=True,exist_ok=False)
    def assets(key,values,base=None):
        files=[]
        for i in range(0,max(1,len(values)),CHUNK):
            payload={"schema_version":1,"license":"CC0-1.0","version":target,key:values[i:i+CHUNK]}
            if base is not None: payload["since"]=base
            raw=canonical(payload)
            compressed=gzip.compress(raw,mtime=0)
            if max(len(raw),len(compressed))>MAX_BYTES:
                raise ValueError("Chunk exceeds size bound")
            digest=hashlib.sha256(compressed).hexdigest()
            name=digest+".json.gz"
            (out/name).write_bytes(compressed)
            files.append({"file":name,"sha256":digest,"bytes":len(compressed)})
        return files
    full=assets("measurements",[rows[k] for k in sorted(rows)])
    manifest={"schema_version":1,"license":"CC0-1.0","version":target,"full":full,"delta":None}
    if since is not None:
        manifest["delta"]={"since":since,"files":assets("changes",[delta[k] for k in sorted(delta)],since)}
    (out/"manifest.json").write_bytes(canonical(manifest))
    (out/"_headers").write_text("/*\n  Access-Control-Allow-Origin: *\n  X-Content-Type-Options: nosniff\n  Cache-Control: public, max-age=300\n/manifest.json\n  Content-Type: application/json; charset=utf-8\n/*.json.gz\n  Content-Type: application/gzip\n")
    (out/"404.html").write_text("Dataset file not found.")
    return manifest


def publish(client,out,bootstrap=False):
    current=client.api("/dataset/version")
    target=valid_version(current["version"])
    envelope(current,target)
    previous=None
    if not bootstrap:
        try:
            previous=json.loads(client.static("manifest.json"))
        except HTTPError as err:
            if err.code!=404: raise
    since=None
    baseline={}
    if previous is not None:
        if valid_version(previous["version"])==target:
            envelope(previous,target)
            return False
        since,baseline=read_previous(client,previous)
    try:
        rows,delta=fetch_changes(client,target,since,baseline)
    except HTTPError as err:
        if err.code!=409 or since is None: raise
        problem=json.loads(err.read(MAX_BYTES))
        if problem.get("error",{}).get("code")!="reset_required": raise
        since=None
        rows,delta=fetch_changes(client,target,None,{})
    # If the dataset changed during preparation, don't publish outdated data.
    if client.api("/dataset/version")["version"]!=target:
        raise ValueError("Dataset changed; retry next scheduled run")
    write_release(out,target,rows,since,delta)
    return True


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--out",required=True)
    parser.add_argument("--bootstrap",action="store_true",help="Ignore previous static release; create full snapshot")
    args=parser.parse_args()
    key=os.environ.get("OBM_PUBLISHER_API_KEY","")
    if not re.fullmatch(r"obm_[a-f0-9]{64}",key):
        raise SystemExit("Publisher API key missing or invalid")
    if publish(Client(key),args.out,args.bootstrap):
        print("Static release staged")
    else:
        print("No dataset change")
