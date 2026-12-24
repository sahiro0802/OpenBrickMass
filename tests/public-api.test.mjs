import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { publicApi } from "../worker/public-api.ts";

function setup(existing = []) {
  const db = new DatabaseSync(":memory:");
  const migration = name => db.exec(readFileSync(new URL("../migrations/"+name+".sql",import.meta.url),"utf8"));
  migration("0001_init");
  function insert(id, status = "approved", part = "3001", grams = 4) {
    db.prepare(`INSERT INTO measurements(id,part_id,color,quantity,total_g,resolution_g,
      notes,nickname,credit_key,evidence_key,manage_hash,rate_key,status,original,cc0)
      VALUES(?,?,'Red',2,?,0.01,'PRIVATE_NOTES','PRIVATE_NICK','PRIVATE_CREDIT','PRIVATE_PHOTO',
      'PRIVATE_MANAGE','PRIVATE_IP',?,1,1)`).run(id,part,grams,status);
  }
  for (const args of existing) insert(...args);
  migration("0004_public_dataset");
  const binding = { prepare(sql) {
    function bind(...args) {
      const statement = db.prepare(sql);
      return { first:async()=>statement.get(...args)??null, all:async()=>({results:statement.all(...args)}) };
    }
    return {bind,first:()=>bind().first(),all:()=>bind().all()};
  }};
  async function request(path, init) {
    return publicApi(new Request("https://example.test/api/v1/"+path, init),binding);
  }
  async function get(path, expected=200) {
    const response = await request(path);
    assert.equal(response.status,expected);
    return response.json();
  }
  const version = async()=>(await get("dataset/version")).version;
  const changes = (query={},status=200)=>get("dataset/changes?"+new URLSearchParams(query),status);
  return {db,insert,request,get,version,changes};
}
test("Empty dataset, version validation, statistics gate, health and conditional GET", async()=>{
  const {get,changes,request,version}=setup();
  const v=await get("dataset/version");
  assert.equal(v.schema_version,1);
  assert.match(v.version,/^[a-f0-9]{32}:0$/);
  assert.equal(v.license,"CC0-1.0");
  assert.equal(v.part_count,undefined);
  assert.deepEqual(await get("stats"),{visible:false});
  assert.deepEqual(await get("health"),{status:"ok",schema_version:1});
  assert.deepEqual((await changes()).changes,[]);
  assert.equal((await changes({since:v.version})).next_cursor,null);
  const res=await request("dataset/version");
  assert.equal(res.headers.get("Access-Control-Allow-Origin"),"*");
  const unchanged=await request("dataset/version",{headers:{"If-None-Match":res.headers.get("ETag")}});
  assert.equal(unchanged.status,304);
  assert.equal(await unchanged.text(),"");
  assert.equal((await request("dataset/version",{method:"POST"})).status,405);
  assert.equal((await request("dataset/changes",{method:"OPTIONS",headers:{Origin:"https://client.example"}})).status,204);
  for (const query of ["limit=0","limit=201","limit=1.2","since=bad","limit=1&limit=2","cursor=1:x","since=bad&target=bad"])
    assert.equal((await request("dataset/changes?"+query)).status,400);
  assert.equal((await request("nonexistent")).status,404);
  const other=await setup().version();
  assert.notEqual(other,await version());
  assert.equal((await changes({since:other},409)).error.code,"reset_required");
});
test("Bootstrap, approval, edits, withdrawals and privacy",async()=>{
  const {db,insert,version,changes,get}=setup([["old","approved"],["draft","pending"],["unknown","unidentified",null],["rejected","rejected"]]);
  let v=await version();
  assert.match(v,/:1$/);
  let baseline=await changes({target:v});
  assert.equal(baseline.changes.length,1);
  assert.equal(baseline.changes[0].measurement.weight_g,2);
  assert.equal(baseline.changes[0].measurement.id,"old");
  assert.equal(baseline.changes[0].op,"upsert");
  assert.ok(!JSON.stringify(baseline).includes("PRIVATE_"));
  assert.ok(!JSON.stringify(baseline).includes("draft"));
  db.prepare("UPDATE measurements SET notes='changed',nickname='changed' WHERE id='old'").run();
  insert("new-pending","pending");
  assert.equal(await version(),v);
  db.prepare("UPDATE measurements SET status='approved' WHERE id='draft'").run();
  let next=await version();
  assert.notEqual(next,v);
  let delta=await changes({since:v,target:next});
  assert.deepEqual(delta.changes.map(c=>c.measurement.id),["draft"]);
  db.prepare("UPDATE measurements SET total_g=6 WHERE id='old'").run();
  let afterEdit=await version();
  assert.equal((await changes({since:next})).changes[0].measurement.weight_g,3);
  db.prepare("UPDATE measurements SET status='withdrawn' WHERE id='old'").run();
  assert.deepEqual((await changes({since:afterEdit})).changes,[{op:"delete",id:"old"}]);
  let afterWithdraw=await version();
  db.prepare("DELETE FROM measurements WHERE id='draft'").run();
  assert.deepEqual((await changes({since:afterWithdraw})).changes,[{op:"delete",id:"draft"}]);
  assert.equal((await get("parts/3001",404)).error.code,"part_not_found");
  assert.deepEqual((await get("parts")).parts,[]);
  assert.equal((await get("stats")).visible,false);
});
test("Initial bootstrap pagination, stable targets, retry, and changes during paging",async()=>{
  const {db,insert,version,changes}=setup([["b","approved"],["a","approved"],["c","approved"]]);
  let target=await version();
  const p1=await changes({target,limit:"1"});
  assert.equal(p1.changes[0].measurement.id,"a");
  const p2=await changes({target,limit:"1",cursor:p1.next_cursor});
  assert.equal(p2.changes[0].measurement.id,"b");
  const p3=await changes({target,limit:"1",cursor:p2.next_cursor});
  assert.equal(p3.changes[0].measurement.id,"c");
  assert.equal(p3.next_cursor,null);
  insert("d");
  let oldTarget=target;
  target=await version();
  assert.equal((await changes({target:oldTarget,cursor:p1.next_cursor},409)).error.code,"dataset_changed");
  assert.deepEqual((await changes({since:oldTarget,target})).changes.map(c=>c.measurement.id),["d"]);
  // A change to a previously approved measurement is always included in the next delta.
  db.prepare("UPDATE measurements SET color='Blue' WHERE id='a'").run();
  assert.equal((await changes({since:target})).changes[0].measurement.color,"Blue");
  // Repeated modifications of the same row result in its latest state, not historical private values.
  db.prepare("UPDATE measurements SET total_g=12 WHERE id='a'").run();
  assert.equal((await changes({since:target})).changes[0].measurement.weight_g,6);
  assert.equal((await changes({since:target})).changes.length,1);
});
test("Transaction rollback, identifier changes and approved-only part lookup",async()=>{
  const {db,insert,version,changes,get}=setup();
  const before=await version();
  db.exec("BEGIN");
  insert("rolled-back");
  db.exec("ROLLBACK");
  assert.equal(await version(),before);
  insert("a","approved","3001");
  insert("b","approved","3001");
  insert("c","approved","3002");
  insert("hidden","pending","3003");
  const x=await get("parts?limit=1");
  assert.deepEqual(x.parts,["3001"]);
  assert.deepEqual((await get("parts?after="+x.next_cursor)).parts,["3002"]);
  const p=await get("parts/3001?limit=1");
  assert.equal(p.measurements[0].id,"a");
  assert.equal((await get("parts/3001?after="+p.next_cursor)).measurements[0].id,"b");
  assert.equal((await get("parts/3003",404)).error.code,"part_not_found");
  assert.ok(!JSON.stringify(p).includes("PRIVATE_"));
  const v=await version();
  db.prepare("UPDATE measurements SET id='renamed' WHERE id='a'").run();
  const delta=(await changes({since:v})).changes;
  assert.deepEqual(delta.find(c=>c.op==="delete"),{op:"delete",id:"a"});
  assert.equal(delta.find(c=>c.op==="upsert").measurement.id,"renamed");
});
test("100 count gate remains unchanged, no publisher data in API",async()=>{
  const {insert,get,changes}=setup();
  for (let i=0;i<99;i++) insert("sample-"+i);
  assert.deepEqual(await get("stats"),{visible:false});
  insert("sample-99");
  assert.deepEqual(await get("stats"),{visible:true,measurements:100,parts:1});
  const page=await changes({limit:"200"});
  assert.equal(page.changes.length,100);
  assert.ok(!JSON.stringify(page).includes("PRIVATE_"));
});
