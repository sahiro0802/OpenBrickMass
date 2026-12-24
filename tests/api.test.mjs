import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker from "../worker/index.ts";
import {
  normalizeName,
  validate,
  csvCell,
  canReview,
  jpegSafe,
} from "../worker/core.ts";
function setup(overrides = {}) {
  const db = new DatabaseSync(":memory:");
  db.exec(
    readFileSync(
      new URL("../migrations/0001_init.sql", import.meta.url),
      "utf8",
    ),
  );
  db.exec(
    readFileSync(
      new URL("../migrations/0002_staff_credentials.sql", import.meta.url),
      "utf8",
    ),
  );
  db.exec(
    readFileSync(
      new URL("../migrations/0003_staff_attempts.sql", import.meta.url),
      "utf8",
    ),
  );
  db.exec(readFileSync(new URL("../migrations/0004_public_dataset.sql", import.meta.url), "utf8"));
  db.exec(readFileSync(new URL("../migrations/0005_api_keys.sql", import.meta.url), "utf8"));
  db.exec(readFileSync(new URL("../migrations/0006_self_service_keys.sql", import.meta.url), "utf8"));
  const prepare = (sql) => ({
    bind(...args) {
      const s = db.prepare(sql);
      return {
        async first() {
          return s.get(...args) ?? null;
        },
        async all() {
          return { results: s.all(...args) };
        },
        async run() {
          return { meta: { changes: Number(s.run(...args).changes) } };
        },
      };
    },
    async first() {
      return this.bind().first();
    },
    async all() {
      return this.bind().all();
    },
    async run() {
      return this.bind().run();
    },
  });
  const e = {
    DB: {
      prepare,
      batch: async (stmts) => {
        db.exec("BEGIN");
        try {
          let r = [];
          for (const s of stmts) r.push(await s.run());
          db.exec("COMMIT");
          return r;
        } catch (e) {
          db.exec("ROLLBACK");
          throw e;
        }
      },
    },
    LOCAL_DEV: "1",
    PUBLIC_ORIGIN: "http://localhost:5173",
    LOCAL_ADMIN_TOKEN: "test-only",
    OWNER_ADMIN_TOKEN: "TestKey9$x",
    ...overrides,
  };
  async function req(
    path,
    { method = "GET", body, admin = false, token } = {},
  ) {
    let h = {};
    if (token) h["X-OBM-Staff-Token"] = token;
    if (admin) h.Authorization = "Bearer test-only";
    if (body && !(body instanceof FormData)) {
      h["Content-Type"] = "application/json";
      body = JSON.stringify(body);
    }
    return worker.fetch(
      new Request("http://localhost/api" + path, { method, headers: h, body }),
      e,
    );
  }
  async function submit(extra = {}) {
    let f = new FormData();
    f.set(
      "data",
      JSON.stringify({
        part_id: "test-part",
        color: "Red",
        quantity: 4,
        total_g: 12,
        resolution_g: 0.01,
        original: true,
        cc0: true,
        credit: true,
        nickname: "Test Name",
        ...extra,
      }),
    );
    return req("/submit", { method: "POST", body: f });
  }
  const action = (o) =>
    req("/admin/action", { method: "POST", body: o, admin: true });
  return { db, req, submit, action };
}
test("unit validation, nickname normalization, export safety and roles", () => {
  assert.equal(normalizeName(" Ｔｅｓｔ   NAME "), "test name");
  assert.equal(canReview("verifier"), false);
  assert.equal(canReview("moderator"), true);
  assert.equal(csvCell("=1+1"), '"\'=1+1"');
  assert.equal(jpegSafe(new Uint8Array([0, 1])), false);
  assert.throws(() =>
    validate({ part_id: "", original: true, cc0: true }, false),
  );
});
test("fresh database starts truly empty; stats and admin protected", async () => {
  let { req } = setup();
  assert.deepEqual(await (await req("/measurements")).json(), []);
  assert.deepEqual(await (await req("/stats")).json(), { visible: false });
  assert.deepEqual(await (await req("/contributors")).json(), []);
  assert.equal((await req("/admin/queue")).status, 403);
  assert.deepEqual((await (await req("/export.json")).json()).measurements, []);
});
test("submission consent, duplicate, unknown photo, secret and review lifecycle", async () => {
  let { req, submit, action } = setup();
  assert.equal((await submit({ original: false })).status, 400);
  assert.equal((await submit({ part_id: "" })).status, 400);
  let res = await submit();
  assert.equal(res.status, 201);
  let receipt = await res.json();
  assert.equal((await submit()).status, 409);
  assert.deepEqual(await (await req("/measurements")).json(), []);
  assert.equal(
    (
      await req("/status", {
        method: "POST",
        body: { id: receipt.id, secret: "bad" },
      })
    ).status,
    404,
  );
  assert.equal(
    (await (await req("/status", { method: "POST", body: receipt })).json())
      .status,
    "pending",
  );
  assert.equal(
    (
      await req("/admin/action", {
        method: "POST",
        body: { id: receipt.id, action: "approve" },
      })
    ).status,
    403,
  );
  assert.equal(
    (await action({ id: receipt.id, action: "approve" })).status,
    200,
  );
  let rows = await (await req("/measurements?q=test-part&color=Red")).json();
  assert.equal(rows[0].weight_g, 3);
  assert.equal(rows[0].nickname, undefined);
  assert.equal(rows[0].manage_hash, undefined);
  assert.equal(
    (await (await req("/measurements?color=Blue")).json()).length,
    0,
  );
  assert.equal(
    (
      await req("/report", {
        method: "POST",
        body: { id: receipt.id, reason: "test only" },
      })
    ).status,
    200,
  );
  assert.equal(
    (await req("/withdraw-credit", { method: "POST", body: receipt })).status,
    200,
  );
  assert.equal(
    (await action({ id: receipt.id, action: "withdraw" })).status,
    200,
  );
  assert.deepEqual(await (await req("/measurements")).json(), []);
});
test("100 approved threshold and deduplicated credit (in-memory synthetic fixtures only)", async () => {
  let { db, req } = setup();
  let ins = db.prepare(
    "INSERT INTO measurements(id,part_id,color,quantity,total_g,resolution_g,nickname,credit_key,manage_hash,rate_key,status,original,cc0) VALUES(?, 'synthetic', 'Black',1,1,.01,?,?,'none','none','approved',1,1)",
  );
  for (let i = 0; i < 99; i++) ins.run(String(i), "Test User", "test user");
  assert.deepEqual(await (await req("/stats")).json(), { visible: false });
  assert.deepEqual(await (await req("/contributors")).json(), []);
  ins.run("99", "TEST USER", "test user");
  assert.equal((await (await req("/stats")).json()).measurements, 100);
  assert.equal((await (await req("/contributors")).json()).length, 1);
  const exported = await (await req("/export.csv")).text();
  assert.ok(!exported.includes("Test User"));
  assert.equal(exported.split("\r\n").length, 101);
});
test("unknown queue cap atomic trigger, photos stay private until staff clearance", async () => {
  let { db, req, action } = setup();
  db.prepare("UPDATE settings SET value='1' WHERE key='unknown_limit'").run();
  let insert = db.prepare(
    "INSERT INTO measurements(id,color,quantity,total_g,resolution_g,manage_hash,rate_key,status,original,cc0,part_photo_key) VALUES(?,'Blue',1,1,.01,'none','none','unidentified',1,1,'test.jpg')",
  );
  insert.run("unknown1");
  assert.throws(() => insert.run("unknown2"), /unknown queue full/);
  assert.deepEqual(await (await req("/unidentified")).json(), []);
  assert.equal((await req("/part-photo/unknown1")).status, 404);
  assert.equal(
    (await action({ id: "unknown1", action: "publish_photo" })).status,
    200,
  );
  assert.equal((await (await req("/unidentified")).json()).length, 1);
  assert.equal(
    (
      await req("/propose", {
        method: "POST",
        body: { id: "unknown1", part_id: "test-part" },
      })
    ).status,
    200,
  );
  assert.equal(
    (await action({ id: "unknown1", action: "identify", part_id: "test-part" }))
      .status,
    200,
  );
  assert.deepEqual(await (await req("/unidentified")).json(), []);
  insert.run("unknown2");
});
test("submission pause and settings limit", async () => {
  let { submit, action } = setup();
  assert.equal(
    (await action({ action: "settings", key: "unknown_limit", value: "501" }))
      .status,
    400,
  );
  assert.equal(
    (await action({ action: "settings", key: "submissions_open", value: "0" }))
      .status,
    200,
  );
  assert.equal((await submit()).status, 503);
});

test("independent staff keys: owner issuance, limited verifier, rotation and revocation", async () => {
  const { req } = setup();
  const owner = "TestKey9$x";
  const call = (body, token = owner) =>
    req("/admin/action", { method: "POST", body, token });
  assert.equal((await req("/admin/me", { token: owner })).status, 200);
  assert.equal((await req("/admin/me", { token: "invalid" })).status, 403);
  let r = await call({
    action: "staff",
    email: "moderator@example.invalid",
    role: "verifier",
  });
  assert.equal(r.status, 200);
  let { token } = await r.json();
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.equal(
    (await (await req("/admin/me", { token })).json()).role,
    "verifier",
  );
  assert.equal(
    (
      await call(
        { action: "staff", email: "new@example.invalid", role: "admin" },
        token,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await call(
        { action: "settings", key: "submissions_open", value: "0" },
        token,
      )
    ).status,
    403,
  );
  let newToken = (
    await (
      await call({
        action: "staff",
        email: "moderator@example.invalid",
        role: "moderator",
      })
    ).json()
  ).token;
  assert.equal((await req("/admin/me", { token })).status, 403);
  assert.equal(
    (await (await req("/admin/me", { token: newToken })).json()).role,
    "moderator",
  );
  assert.equal(
    (
      await call({
        action: "staff",
        email: "moderator@example.invalid",
        role: "remove",
      })
    ).status,
    200,
  );
  assert.equal((await req("/admin/me", { token: newToken })).status, 403);
});

test("ten-character owner token and temporary failed-attempt limit", async () => {
  const { req, db } = setup();
  assert.equal((await req("/admin/me", { token: "TestKey9$x" })).status, 200);
  for (let i = 0; i < 5; i++)
    assert.equal(
      (await req("/admin/me", { token: "wrong-key-123" })).status,
      403,
    );
  assert.equal((await req("/admin/me", { token: "TestKey9$x" })).status, 429);
  db.exec("UPDATE staff_attempts SET window_start=0");
  assert.equal((await req("/admin/me", { token: "TestKey9$x" })).status, 200);
});

test("owner storage diagnostic is isolated, checks authentication and deletes probe", async () => {
  const { req, db } = setup({
    SUPABASE_URL: "https://storage.test.invalid",
    SUPABASE_PUBLISHABLE_KEY: "public-test-key",
    SUPABASE_STORAGE_EMAIL: "obm@example.invalid",
    SUPABASE_STORAGE_PASSWORD: "test-only",
    SUPABASE_STORAGE_UID: "test-user",
  });
  db.exec("UPDATE settings SET value='0' WHERE key='submissions_open'");
  let saved = null,
    login = 0;
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    let u = new URL(url);
    assert.equal(u.hostname, "storage.test.invalid");
    if (u.pathname === "/auth/v1/token") {
      login++;
      assert.equal(options.headers.apikey, "public-test-key");
      assert.equal(JSON.parse(options.body).email, "obm@example.invalid");
      return Response.json({
        user: { id: "test-user" },
        access_token: "mock-jwt",
        expires_in: 3600,
      });
    }
    assert.match(u.pathname, /obm-evidence\/[0-9a-f-]+-evidence\.jpg$/);
    if (!options.headers?.Authorization)
      return new Response(null, { status: 403 });
    assert.equal(options.headers.Authorization, "Bearer mock-jwt");
    if (options.method === "POST") {
      saved = options.body;
      return Response.json({ ok: true });
    }
    if (options.method === "DELETE") {
      saved = null;
      return Response.json({ ok: true });
    }
    return saved ? new Response(saved) : new Response(null, { status: 404 });
  };
  try {
    assert.equal(
      (await req("/admin/storage-test", { method: "POST" })).status,
      403,
    );
    assert.deepEqual(
      await (
        await req("/admin/storage-test", {
          method: "POST",
          token: "TestKey9$x",
        })
      ).json(),
      { ok: true, upload: true, download: true, private: true, removed: true },
    );
    assert.equal(saved, null);
    assert.equal(login, 1);
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM measurements").get().n,
      0,
    );
  } finally {
    globalThis.fetch = original;
  }
});

test("Japanese and English names, and literal LIKE metacharacters in both search APIs", async () => {
  const { db, req } = setup();
  const catalog = db.prepare(
    "INSERT INTO catalog(part_id,name_en,name_ja,source,license) VALUES(?,?,?,'isolated-test','test')",
  );
  catalog.run("fixture-a", "Beam 50%_\\ test", "テスト梁");
  catalog.run("fixture-b", "Beam 50XY test", "別部品");
  const ins = db.prepare(
    "INSERT INTO measurements(id,part_id,color,quantity,total_g,resolution_g,manage_hash,rate_key,status,original,cc0) VALUES(?,?,'Red',1,1,.01,'none','none','approved',1,1)",
  );
  ins.run("fixture-a", "fixture-a");
  ins.run("fixture-b", "fixture-b");
  for (const path of ["/catalog", "/measurements"]) {
    for (const query of ["テスト梁", "bEAm 50%_\\", "%", "_", "\\"]) {
      const result = await req(path + "?q=" + encodeURIComponent(query));
      assert.equal(result.status, 200);
      assert.deepEqual(
        (await result.json()).map((r) => r.part_id),
        ["fixture-a"],
      );
    }
    assert.equal((await (await req(path + "?q=Beam")).json()).length, 2);
  }
});

test("admin filtering, bounded pages, deterministic order, scoped proposals and independent report pages", async () => {
  const { db, req } = setup();
  const ins = db.prepare(
    "INSERT INTO measurements(id,part_id,color,quantity,total_g,resolution_g,manage_hash,rate_key,status,original,cc0,created_at) VALUES(?,'test-part','Red',1,1,.01,'none','none',?,1,1,'2026-01-01 00:00:00')",
  );
  for (let n = 0; n < 57; n++)
    ins.run(
      "fixture-" + String(n).padStart(2, "0"),
      n < 53 ? "pending" : "approved",
    );
  for (let n = 0; n < 30; n++)
    db.prepare(
      "INSERT INTO reports(id,measurement_id,reason,rate_key) VALUES(?,?,?,'test')",
    ).run("report-" + String(n).padStart(2, "0"), "fixture-00", "test");
  db.prepare(
    "INSERT INTO proposals(id,measurement_id,part_id,rate_key) VALUES('p1','fixture-00','a','test'),('p2','fixture-52','b','test')",
  ).run();
  assert.equal((await req("/admin/queue?page=1")).status, 403);
  const queue = async (path) => {
    const res = await req("/admin/queue" + path, { admin: true });
    assert.equal(res.status, 200);
    return res.json();
  };
  const p1 = await queue("?status=pending&page=1"),
    p2 = await queue("?status=pending&page=2&report_page=2"),
    p3 = await queue("?status=pending&page=3");
  assert.equal(p1.measurements.length, 25);
  assert.equal(p2.measurements.length, 25);
  assert.equal(p3.measurements.length, 3);
  assert.equal(
    new Set(
      [...p1.measurements, ...p2.measurements, ...p3.measurements].map(
        (r) => r.id,
      ),
    ).size,
    53,
  );
  assert.equal(p1.hasNext, true);
  assert.equal(p3.hasNext, false);
  assert.deepEqual(
    p1.proposals.map((r) => r.part_id),
    ["b"],
  );
  assert.deepEqual(
    p3.proposals.map((r) => r.part_id),
    ["a"],
  );
  assert.equal(p1.reports.length, 25);
  assert.equal(p2.reports.length, 5);
  assert.equal(p2.reportsHasNext, false);
  assert.equal((await queue("?status=approved")).measurements.length, 4);
  for (const query of [
    "?page=0",
    "?page=-1",
    "?page=1.5",
    "?page=20001",
    "?status=bad",
    "?report_page=0",
  ])
    assert.equal(
      (await req("/admin/queue" + query, { admin: true })).status,
      400,
    );
  assert.equal(p1.settings.unknown_limit, "50");
  assert.equal(
    p1.measurements.some((r) => "manage_hash" in r || "rate_key" in r),
    false,
  );
});

test("Pages security headers on HTML and preview remains fail closed", async () => {
  const { onRequest } = await import("../pages/functions/_middleware.ts");
  const request = new Request("https://openbrickmass.pages.dev/");
  const next = async () =>
    new Response("<html></html>", { headers: { "Content-Type": "text/html" } });
  const publicPage = await onRequest({
    request,
    env: { OBM_PUBLIC: "1" },
    next,
  });
  const policy = publicPage.headers.get("Content-Security-Policy");
  assert.ok(
    policy.includes(
      "script-src 'self' https://challenges.cloudflare.com https://static.cloudflareinsights.com",
    ),
  );
  assert.ok(
    policy.includes("connect-src") &&
      policy.includes("https://cloudflareinsights.com"),
  );
  assert.ok(
    policy.includes("frame-ancestors 'none'") &&
      !policy.includes("'unsafe-eval'"),
  );
  assert.equal(
    policy,
    readFileSync(new URL("../public/_headers", import.meta.url), "utf8").match(
      /Content-Security-Policy: (.+)/,
    )[1],
  );
  assert.equal((await onRequest({ request, env: {}, next })).status, 503);
  assert.equal(
    (
      await onRequest({
        request,
        env: { OBM_PREVIEW_PASSWORD: "isolated-test-long-preview-password" },
        next,
      })
    ).status,
    401,
  );
});

test("route status, canonical trailing slash, and route-specific metadata", async () => {
  const { onRequest } = await import("../pages/functions/_middleware.ts");
  const next = async () => new Response(
    '<html><head><title>OpenBrickMass</title><meta name="description" content="old"><meta property="og:title" content="old"><meta property="og:description" content="old"></head></html>',
    {headers:{"Content-Type":"text/html"}}
  );
  const env = {OBM_PUBLIC:"1"};
  const run = async path => onRequest({request:new Request("https://openbrickmass.pages.dev"+path),env,next});
  const missing = await run("/nonexistent-xyz");
  assert.equal(missing.status,404);
  assert.match(await missing.text(),/Page not found/);
  assert.equal(missing.headers.get("X-Robots-Tag"),"noindex");
  const canonical = await run("/database/?q=2780");
  assert.equal(canonical.status,308);
  assert.equal(canonical.headers.get("Location"),"https://openbrickmass.pages.dev/database?q=2780");
  const guide = await run("/guide");
  assert.equal(guide.status,200);
  assert.match(await guide.text(),/Measurement guide/);
  const developers = await run("/developers");
  assert.equal(developers.status,200);
  assert.match(await developers.text(),/API & keys/);
  assert.equal((await run("/DATABASE")).status,404);
});

test("invalid color is rejected and all documented colors remain valid", () => {
  const base = {part_id:"2780", quantity:1, total_g:1, resolution_g:0.01, original:true, cc0:true};
  assert.throws(()=>validate({...base,color:"arbitrary"},false),/Invalid color/);
  for (const color of ["unknown","Black","White","Light Bluish Gray","Dark Bluish Gray","Light Gray","Dark Gray","Red","Blue","Yellow","Green","Tan","Orange","Brown","Transparent","Other"]) {
    assert.equal(validate({...base,color},false).color,color);
  }
});

test("CSV export begins with UTF-8 BOM for spreadsheets", async () => {
  const {req} = setup();
  const bytes = new Uint8Array(await (await req("/export.csv")).arrayBuffer());
  assert.deepEqual(Array.from(bytes.slice(0,3)), [0xef,0xbb,0xbf]);
});

test("public v1 sync through the real worker router follows moderation", async () => {
  const { req, submit, action } = setup();
  const start = await (await req("/v1/dataset/version")).json();
  const receipt = await (await submit({part_id: "sync-fixture"})).json();
  assert.equal((await (await req("/v1/dataset/version")).json()).version, start.version);
  assert.equal((await action({id: receipt.id, action:"approve"})).status, 200);
  const approved = await (await req("/v1/dataset/changes?"+new URLSearchParams({since:start.version}))).json();
  assert.equal(approved.changes[0].measurement.part_id, "sync-fixture");
  assert.equal(approved.changes[0].measurement.weight_g, 3);
  assert.equal((await action({id: receipt.id, action:"withdraw"})).status, 200);
  const withdrawn = await (await req("/v1/dataset/changes?"+new URLSearchParams({since:approved.version}))).json();
  assert.deepEqual(withdrawn.changes,[{op:"delete",id:receipt.id}]);
});

test("admin API key issuance and revocation integrates with worker router",async()=>{
  const { req }=setup();
  const issue={method:"POST",body:{action:"issue",label:"test-only"}};
  assert.equal((await req("/admin/api-keys",issue)).status,403);
  const response=await req("/admin/api-keys",{...issue,admin:true});
  assert.equal(response.status,201);
  const key=await response.json();
  assert.match(key.api_key,/^obm_[a-f0-9]{64}$/);
  const keys=await (await req("/admin/api-keys",{admin:true})).json();
  assert.equal(keys.keys[0].id,key.id);
  assert.equal(keys.keys[0].token_hash,undefined);
  assert.equal((await req("/admin/api-keys",{method:"POST",admin:true,body:{action:"revoke",id:key.id}})).status,200);
});

test("self-service endpoints are routed and fail closed without production configuration",async()=>{
  const {req}=setup();
  const config=await (await req("/config")).json();
  assert.equal(config.selfServiceKeys,false);
  assert.equal((await req("/keys/issue")).status,405);
  assert.equal((await req("/keys/issue",{method:"POST",body:{token:"fixture"}})).status,403);
});
