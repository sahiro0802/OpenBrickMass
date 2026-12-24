import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { checkApiAccess,manageApiKeys } from "../worker/api-access.ts";
function setup() {
  const db=new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/0005_api_keys.sql",import.meta.url),"utf8"));
  db.exec(readFileSync(new URL("../migrations/0006_self_service_keys.sql",import.meta.url),"utf8"));
  let reads=0,writes=0;
  const DB={prepare(sql){return {bind(...args){const s=db.prepare(sql); return {
    async first(){reads++; return s.get(...args)??null},
    async all(){reads++;return {results:s.all(...args)}},
    async run(){writes++; return {meta:{changes:Number(s.run(...args).changes)}}}
  }}}}};
  function limiter(max){const counts=new Map();return {counts,async limit({key}){let n=(counts.get(key)??0)+1;counts.set(key,n);return {success:n<=max}}}}
  const e={DB,RATE_SECRET:"synthetic-secret",API_IP_LIMIT:limiter(180),API_ANON_LIMIT:limiter(30),API_KEY_LIMIT:limiter(120),API_SHARED_LIMIT:limiter(600)};
  const req=(token,ip="192.0.2.1")=>new Request("https://example.test/api/v1/parts",{headers:{"CF-Connecting-IP":ip,...(token===undefined?{}:{"X-OBM-API-Key":token})}});
  const admin=(body,role="owner")=>manageApiKeys(new Request("https://example.test/api/admin/api-keys",body?{method:"POST",body:JSON.stringify(body)}:{}),DB,role);
  return {db,e,req,admin,counts:()=>({reads,writes})};
}
test("issue, list and revoke: no plaintext key in DB or listing, role enforced",async()=>{
  const {admin,db,e,req}=setup();
  assert.equal((await admin({action:"issue",label:"test"},"moderator")).status,403);
  const res=await admin({action:"issue",label:"test"});
  assert.equal(res.status,201);
  const issued=await res.json();
  assert.match(issued.api_key,/^obm_[0-9a-f]{64}$/);
  assert.equal(res.headers.get("Cache-Control"),"no-store");
  const row=db.prepare("SELECT * FROM public_api_keys").get();
  assert.notEqual(row.token_hash,issued.api_key);
  assert.equal(row.token_hash.length,64);
  assert.ok(!JSON.stringify(await (await admin()).json()).includes(row.token_hash));
  assert.equal(await checkApiAccess(req(issued.api_key),e),null);
  assert.equal((await admin({action:"revoke",id:issued.id})).status,200);
  assert.equal((await checkApiAccess(req(issued.api_key),e)).status,401);
});
test("anonymous limit 30/IP, distinct clients, invalid token rejected before lookup",async()=>{
  const {e,req,counts}=setup();
  for(let i=0;i<30;i++) assert.equal(await checkApiAccess(req(),e),null);
  const denied=await checkApiAccess(req(),e);
  assert.equal(denied.status,429);
  assert.equal(denied.headers.get("Retry-After"),"60");
  assert.equal(await checkApiAccess(req(undefined,"192.0.2.2"),e),null);
  assert.equal((await checkApiAccess(req("bad","192.0.2.3"),e)).status,401);
  assert.deepEqual(counts(),{reads:0,writes:0});
});
test("key limit is per key across IPs; read-only access causes no database writes",async()=>{
  const {e,req,admin,counts}=setup();
  const k=(await (await admin({action:"issue",label:"fixture"})).json()).api_key;
  for(let i=0;i<120;i++) assert.equal(await checkApiAccess(req(k,"192.0.2."+(i%30)),e),null);
  assert.equal((await checkApiAccess(req(k,"192.0.2.99"),e)).status,429);
  assert.deepEqual(counts(),{reads:121,writes:1});
});
test("synthetic 5,000 requests: shared location gate caps DB work; no reads for anonymous flood",async()=>{
  const {e,req,counts}=setup();
  const start=performance.now();let admitted=0;
  for(let i=0;i<5000;i++){
    let denied=await checkApiAccess(req(undefined,"192.0.2."+(i%250)),e);
    if(!denied) admitted++; else assert.equal(denied.status,429);
  }
  assert.equal(admitted,600);
  assert.deepEqual(counts(),{reads:0,writes:0});
  console.log("Synthetic limiter replay: 5000 requests, admitted="+admitted+", elapsed_ms="+Math.round(performance.now()-start));
});
test("missing production bindings fail closed; no local bypass on production host",async()=>{
  const {e,req}=setup();
  delete e.API_SHARED_LIMIT;e.LOCAL_DEV="1";
  assert.equal((await checkApiAccess(req(),e)).status,503);
});
