import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {spawnSync} from "node:child_process";
import {buildSync} from "esbuild";
import {publicKeyAction,sourceNetwork,verifyIssueChallenge,cleanSelfServiceKeys,issuanceReady} from "../worker/self-service-keys.ts";
import {checkApiAccess,manageApiKeys} from "../worker/api-access.ts";
function setup(){
  const db=new DatabaseSync(":memory:");
  for(const file of ["0005_api_keys.sql","0006_self_service_keys.sql"])
    db.exec(readFileSync(new URL("../migrations/"+file,import.meta.url),"utf8"));
  const prepare=sql=>{
    const bound=(...args)=>({
      exec(){return {meta:{changes:Number(db.prepare(sql).run(...args).changes)}}},
      async run(){return this.exec()},
      async first(){return db.prepare(sql).get(...args)??null},
      async all(){return {results:db.prepare(sql).all(...args)}}
    });
    return {...bound(),bind:bound};
  };
  const DB={prepare,async batch(stmts){db.exec("BEGIN");try{const r=stmts.map(s=>s.exec());db.exec("COMMIT");return r}catch(e){db.exec("ROLLBACK");throw e}}};
  const limiter=(max=Infinity)=>{const counts=new Map();return {async limit({key}){const n=(counts.get(key)||0)+1;counts.set(key,n);return {success:n<=max}}}};
  const e={DB,PUBLIC_ORIGIN:"https://example.test",RATE_SECRET:"fixture-secret",TURNSTILE_SITE_KEY:"fixture",TURNSTILE_SECRET:"fixture",PUBLIC_KEY_ISSUANCE_ENABLED:"1",
    API_ISSUE_IP_LIMIT:limiter(),API_ISSUE_SHARED_LIMIT:limiter(),API_IP_LIMIT:limiter(),API_ANON_LIMIT:limiter(),API_KEY_LIMIT:limiter(),API_SHARED_LIMIT:limiter()};
  let calls=0;const verify=async(_e,token)=>{calls++;return token!=="bad"};
  const req=(token,ip="192.0.2.1",extras={})=>new Request(e.PUBLIC_ORIGIN+"/api/keys/issue",{
    method:"POST",headers:{"Origin":e.PUBLIC_ORIGIN,"Content-Type":"application/json","CF-Connecting-IP":ip,...extras},body:JSON.stringify({token})});
  const issue=(token,ip,extras)=>publicKeyAction(req(token,ip,extras),e,verify);
  const revoke=key=>publicKeyAction(new Request(e.PUBLIC_ORIGIN+"/api/keys/revoke",{method:"POST",headers:{Origin:e.PUBLIC_ORIGIN,"Content-Type":"application/json","CF-Connecting-IP":"192.0.2.1","X-OBM-API-Key":key},body:"{}"}),e,verify);
  const read=key=>checkApiAccess(new Request(e.PUBLIC_ORIGIN+"/api/v1/health",{headers:{"CF-Connecting-IP":"192.0.2.1","X-OBM-API-Key":key}}),e);
  return {db,e,issue,req,revoke,read,verify,limiter,calls:()=>calls};
}
test("self-service issues without accounts, stores only digests, limits source and replay; key can read and revoke",async()=>{
  const {db,issue,read,revoke}=setup();
  const r=await issue("challenge-1");
  assert.equal(r.status,201);assert.equal(r.headers.get("Cache-Control"),"no-store");
  const {api_key,expires_at}=await r.json();
  assert.match(api_key,/^obm_[a-f0-9]{64}$/);
  assert.ok(Math.abs(Date.parse(expires_at)-Date.now()-90*86400000)<10000);
  assert.equal(await read(api_key),null);
  const stored=db.prepare("SELECT * FROM public_api_keys").get();
  assert.equal(stored.issued_via,"self");assert.equal(stored.token_hash.length,64);
  assert.notEqual(stored.token_hash,api_key);
  const ledger=db.prepare("SELECT * FROM public_api_key_issuance").get();
  assert.equal(ledger.source_hash.length,64);assert.equal(ledger.challenge_hash.length,64);
  assert.ok(!JSON.stringify([stored,ledger]).includes("192.0.2.1"));
  assert.ok(!JSON.stringify([stored,ledger]).includes("challenge-1"));
  assert.equal((await issue("challenge-1","192.0.2.2")).status,429);
  assert.equal((await issue("challenge-2")).status,201);
  assert.equal((await issue("challenge-3")).status,429);
  assert.equal((await revoke(api_key)).status,200);
  assert.equal((await read(api_key)).status,401);
  assert.equal((await issue("challenge-4")).status,429,"revocation does not restore daily allowance");
});
test("IPv6 normalized /64, IPv4-mapped address, malformed source denied",async()=>{
  assert.equal(sourceNetwork("2001:db8:1:2::3"),sourceNetwork("2001:0db8:0001:0002:ffff::42"));
  assert.notEqual(sourceNetwork("2001:db8:1:2::3"),sourceNetwork("2001:db8:1:3::3"));
  assert.equal(sourceNetwork("::ffff:192.0.2.1"),"192.0.2.1");
  assert.equal(sourceNetwork("300.1.1.1"),null);assert.equal(sourceNetwork("invalid"),null);
  const {issue}=setup();
  assert.equal((await issue("a","2001:db8:1:2::1")).status,201);
  assert.equal((await issue("b","2001:db8:1:2::2")).status,201);
  assert.equal((await issue("c","2001:db8:1:2::3")).status,429);
  assert.equal((await issue("d","2001:db8:1:3::3")).status,201);
  assert.equal((await issue("e","invalid")).status,503);
});
test("global daily limit is atomic across distinct clients and concurrent requests",async()=>{
  const {db,issue}=setup();
  const results=await Promise.all(Array.from({length:130},(_,i)=>issue("challenge-"+i,"198.51.100."+i)));
  assert.equal(results.filter(r=>r.status===201).length,100);
  assert.equal(results.filter(r=>r.status===429).length,30);
  assert.equal(db.prepare("SELECT count(*) n FROM public_api_keys").get().n,100);
  assert.equal(db.prepare("SELECT count(*) n FROM public_api_key_issuance").get().n,100);
});
test("native gates precede Turnstile; origin, body, missing configuration and non-POST fail closed",async()=>{
  const {e,issue,req,calls,limiter,verify}=setup();
  assert.equal((await issue("a",undefined,{Origin:"https://evil.test"})).status,403);
  assert.equal((await issue("x".repeat(5000))).status,400);
  assert.equal((await publicKeyAction(new Request(e.PUBLIC_ORIGIN+"/api/keys/issue"),e,verify)).status,405);
  assert.equal((await issue("bad")).status,403);
  assert.equal(calls(),1);
  e.API_ISSUE_IP_LIMIT=limiter(1);
  assert.equal((await issue("a")).status,201);
  assert.equal((await issue("b")).status,429);
  assert.equal(calls(),2);
  delete e.TURNSTILE_SECRET;
  assert.equal(issuanceReady(e),false);
  assert.equal((await issue("c","192.0.2.2")).status,503);
  e.LOCAL_DEV="1";
  assert.equal((await issue("c","192.0.2.2")).status,503);
});
test("Turnstile success requires exact hostname and action, HTTP success and no replay",async()=>{
  const {e}=setup();
  const mock=(v,status=200)=>async(url,options)=>{
    assert.equal(url,"https://challenges.cloudflare.com/turnstile/v0/siteverify");
    assert.equal(options.method,"POST");assert.equal(options.redirect,"manual");
    assert.equal(new Headers(options.headers).get("Content-Type"),"application/x-www-form-urlencoded");
    assert.equal(options.body.get("response"),"fixture-challenge");
    return Response.json(v,{status});
  };
  const v={success:true,hostname:"example.test",action:"api_key_issue"};
  assert.equal(await verifyIssueChallenge(e,"fixture-challenge",mock(v)),true);
  for(const x of [{...v,hostname:"other.test"},{...v,action:"submission"},{...v,success:false},{...v,action:undefined}])
    assert.equal(await verifyIssueChallenge(e,"fixture-challenge",mock(x)),false);
  assert.equal(await verifyIssueChallenge(e,"fixture-challenge",mock(v,500)),false);
  assert.equal(await verifyIssueChallenge(e,"fixture-challenge",mock(v,302)),false);
  assert.equal(await verifyIssueChallenge(e,"fixture-challenge",async()=>{throw Error("offline")}),false);
});
test("Siteverify request works inside workerd with the production compatibility date",()=>{
  const dir=mkdtempSync(join(tmpdir(),"obm-siteverify-"));
  try {
    const date=readFileSync(new URL("../wrangler.toml",import.meta.url),"utf8").match(/compatibility_date\s*=\s*"([^"]+)"/)?.[1];
    assert.ok(date);
    buildSync({
      stdin:{contents:`
        import {verifyIssueChallenge} from "./worker/self-service-keys.ts";
        const env={PUBLIC_ORIGIN:"https://example.test",TURNSTILE_SECRET:"fixture-secret"};
        export default {async test(){
          const valid={success:true,hostname:"example.test",action:"api_key_issue"};
          let called=0;
          const mock=(status)=>async(url,init)=>{
            // The actual old Workers runtime rejects unsupported Fetch options here.
            const req=new Request(url,init);
            if(req.redirect!=="manual" || req.method!=="POST" ||
               req.headers.get("Content-Type")!=="application/x-www-form-urlencoded")
              throw Error("unsafe Siteverify request");
            const body=new URLSearchParams(await req.text());
            if(body.get("secret")!=="fixture-secret" || body.get("response")!=="fixture-challenge")
              throw Error("invalid form body");
            called++;
            return Response.json(valid,{status});
          };
          if(!await verifyIssueChallenge(env,"fixture-challenge",mock(200)))
            throw Error("valid Siteverify response rejected");
          if(await verifyIssueChallenge(env,"fixture-challenge",mock(302)))
            throw Error("redirected Siteverify response accepted");
          if(called!==2)throw Error("request construction failed");
        }};
      `,resolveDir:fileURLToPath(new URL("..",import.meta.url)),loader:"ts"},
      bundle:true,format:"esm",outfile:join(dir,"index.js")
    });
    writeFileSync(join(dir,"wrangler.json"),JSON.stringify({name:"turnstile_runtime_test",main:"index.js",compatibility_date:date,no_bundle:true}));
    const require=createRequire(import.meta.url);
    const workerd=require.resolve("workerd/bin/workerd");
    const run=spawnSync(workerd,["test",join(dir,"wrangler.json")],{encoding:"utf8",timeout:20000});
    assert.equal(run.status,0,run.error?.message??run.stdout+run.stderr);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
test("capacity reserves room for admin, expiry enforced, admin keys unaffected, cleanup bounded",async()=>{
  const {db,e,issue,read,revoke}=setup();
  const pre=await manageApiKeys(new Request(e.PUBLIC_ORIGIN+"/api/admin/api-keys",{method:"POST",body:JSON.stringify({action:"issue",label:"publisher"})}),e.DB,"owner");
  const admin=(await pre.json()).api_key;
  const self=(await (await issue("first")).json()).api_key;
  const ins=db.prepare("INSERT INTO public_api_keys(id,token_hash,label,issued_via,expires_at) VALUES(?,?,?,'self',datetime('now','+90 days'))");
  for(let i=0;i<899;i++)ins.run("id-"+i,"digest-"+i,"fixture");
  assert.equal((await issue("second","192.0.2.2")).status,429);
  assert.equal(await read(admin),null);
  assert.equal((await revoke(admin)).status,200);
  assert.equal(await read(admin),null);
  db.prepare("UPDATE public_api_keys SET expires_at=datetime('now','-31 days') WHERE issued_via='self'").run();
  assert.equal((await read(self)).status,401);
  db.prepare("INSERT INTO public_api_key_issuance VALUES('old','2000-01-01','old-source','old-challenge')").run();
  await cleanSelfServiceKeys(e);
  assert.equal(db.prepare("SELECT count(*) n FROM public_api_keys WHERE issued_via='self'").get().n,0);
  assert.equal(db.prepare("SELECT count(*) n FROM public_api_key_issuance WHERE id='old'").get().n,0);
  assert.equal(await read(admin),null);
  assert.equal((await issue("third","192.0.2.2")).status,201);
});
