import { publicKeyAction, issuanceReady, cleanSelfServiceKeys, type SelfServiceEnv } from "./self-service-keys.ts";
import { checkApiAccess, manageApiKeys, type ApiAccessEnv } from "./api-access.ts";
import { publicApi } from "./public-api.ts";
import { createRemoteJWKSet, jwtVerify } from "jose";
import {
  validate,
  normalizeName,
  csvCell,
  canReview,
  jpegSafe,
  partPattern,
} from "./core.ts";
interface Env extends ApiAccessEnv, SelfServiceEnv {
  DB: D1Database;
  PUBLIC_ORIGIN: string;
  UNKNOWN_LIMIT: string;
  TURNSTILE_SECRET?: string;
  TURNSTILE_SITE_KEY?: string;
  RATE_SECRET?: string;
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_STORAGE_EMAIL?: string;
  SUPABASE_STORAGE_PASSWORD?: string;
  SUPABASE_STORAGE_UID?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  OWNER_EMAIL?: string;
  OWNER_ADMIN_TOKEN?: string;
  LOCAL_DEV?: string;
  LOCAL_ADMIN_TOKEN?: string;
}
const json = (v: unknown, status = 200) =>
  Response.json(v, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
const err = (s: string, status = 400) => json({ error: s }, status);
const uuid = () => crypto.randomUUID();
const sha = async (s: string) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)),
    ),
    (x) => x.toString(16).padStart(2, "0"),
  ).join("");
async function rateKey(r: Request, e: Env) {
  if (!e.RATE_SECRET && e.LOCAL_DEV !== "1")
    throw Error("Service not configured");
  return sha(
    (e.RATE_SECRET ?? "local") +
      "|" +
      new Date().toISOString().slice(0, 10) +
      "|" +
      (r.headers.get("CF-Connecting-IP") ?? "local"),
  );
}
async function captcha(r: Request, e: Env, token: string) {
  if (e.LOCAL_DEV === "1" && new URL(r.url).hostname === "localhost")
    return true;
  if (!e.TURNSTILE_SECRET || !token) return false;
  const res = await fetch(
    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    {
      method: "POST",
      body: new URLSearchParams({
        secret: e.TURNSTILE_SECRET,
        response: token,
      }),
    },
  );
  const v: any = await res.json();
  return v.success === true && v.hostname === new URL(e.PUBLIC_ORIGIN).hostname;
}
async function secureEqual(a: string, b: string) {
  const x = await sha(a),
    y = await sha(b);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0;
}
function staffToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}
async function staff(r: Request, e: Env) {
  let email = "";
  const token = r.headers.get("X-OBM-Staff-Token") ?? "";
  if (token) {
    if (token.length < 10 || token.length > 128) return null;
    if (
      e.OWNER_ADMIN_TOKEN &&
      e.OWNER_ADMIN_TOKEN.length >= 10 &&
      (await secureEqual(token, e.OWNER_ADMIN_TOKEN))
    )
      return {
        email: e.OWNER_EMAIL ?? "owner@openbrickmass.invalid",
        role: "owner",
      };
    if (!/^[a-f0-9]{64}$/.test(token)) return null;
    const row = await e.DB.prepare(
      "SELECT s.email,s.role FROM staff_credentials c JOIN staff s ON s.email=c.email WHERE c.token_hash=?",
    )
      .bind(await sha(token))
      .first<{ email: string; role: string }>();
    return row ?? null;
  }
  if (
    e.LOCAL_DEV === "1" &&
    new URL(r.url).hostname === "localhost" &&
    e.LOCAL_ADMIN_TOKEN &&
    r.headers.get("Authorization") === "Bearer " + e.LOCAL_ADMIN_TOKEN
  ) {
    email = "local@example.invalid";
    return { email, role: "owner" };
  }
  if (!e.ACCESS_TEAM_DOMAIN || !e.ACCESS_AUD) return null;
  try {
    const base = "https://" + e.ACCESS_TEAM_DOMAIN;
    const jwt = r.headers.get("Cf-Access-Jwt-Assertion");
    if (!jwt) return null;
    const { payload } = await jwtVerify(
      jwt,
      createRemoteJWKSet(new URL(base + "/cdn-cgi/access/certs")),
      { issuer: base, audience: e.ACCESS_AUD },
    );
    email = String(payload.email ?? "").toLowerCase();
    if (!email) return null;
    if (email === e.OWNER_EMAIL?.toLowerCase()) return { email, role: "owner" };
    const row = await e.DB.prepare("SELECT role FROM staff WHERE email=?")
      .bind(email)
      .first<{ role: string }>();
    return row ? { email, role: row.role } : null;
  } catch {
    return null;
  }
}
const storageReady = (e: Env) =>
  !!(
    e.SUPABASE_URL &&
    e.SUPABASE_PUBLISHABLE_KEY &&
    e.SUPABASE_STORAGE_EMAIL &&
    e.SUPABASE_STORAGE_PASSWORD &&
    e.SUPABASE_STORAGE_UID
  );
let storageSession:
  | { uid: string; url: string; token: string; expires: number }
  | undefined;
async function storageHeaders(e: Env): Promise<Record<string, string>> {
  if (!storageReady(e)) throw Error("Photo storage not configured");
  if (
    !storageSession ||
    storageSession.uid !== e.SUPABASE_STORAGE_UID ||
    storageSession.url !== e.SUPABASE_URL ||
    storageSession.expires < Date.now() + 60000
  ) {
    const r = await fetch(
      e.SUPABASE_URL + "/auth/v1/token?grant_type=password",
      {
        method: "POST",
        headers: {
          apikey: e.SUPABASE_PUBLISHABLE_KEY!,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: e.SUPABASE_STORAGE_EMAIL,
          password: e.SUPABASE_STORAGE_PASSWORD,
        }),
      },
    );
    if (!r.ok) throw Error("Photo storage authentication failed");
    const v: any = await r.json();
    if (
      v.user?.id !== e.SUPABASE_STORAGE_UID ||
      typeof v.access_token !== "string" ||
      !Number.isFinite(v.expires_in) ||
      v.expires_in <= 0
    )
      throw Error("Photo storage authentication failed");
    storageSession = {
      uid: e.SUPABASE_STORAGE_UID!,
      url: e.SUPABASE_URL!,
      token: v.access_token,
      expires: Date.now() + Math.min(v.expires_in, 3600) * 1000,
    };
  }
  return {
    Authorization: "Bearer " + storageSession.token,
    apikey: e.SUPABASE_PUBLISHABLE_KEY!,
  };
}
const objectKey =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-(part|evidence)\.jpg$/;
async function fileUpload(e: Env, f: File, key: string) {
  const b = new Uint8Array(await f.arrayBuffer());
  if (f.type !== "image/jpeg" || !jpegSafe(b) || !objectKey.test(key))
    throw Error("Invalid JPEG or image metadata; use the site image converter");
  if (e.LOCAL_DEV === "1" && !e.SUPABASE_URL) return null;
  const response = await fetch(
    e.SUPABASE_URL + "/storage/v1/object/obm-evidence/" + key,
    {
      method: "POST",
      headers: {
        ...(await storageHeaders(e)),
        "Content-Type": "image/jpeg",
        "Cache-Control": "no-store",
        "x-upsert": "false",
      },
      body: b,
    },
  );
  if (!response.ok) throw Error("Photo upload failed");
  return key;
}
async function fileRead(e: Env, key: string) {
  if (!storageReady(e) || !objectKey.test(key))
    return err("Photo unavailable", 404);
  const r = await fetch(
    e.SUPABASE_URL +
      "/storage/v1/object/authenticated/obm-evidence/" +
      key +
      "?cacheNonce=" +
      uuid(),
    { headers: { ...(await storageHeaders(e)), "Cache-Control": "no-store" } },
  );
  return r.ok
    ? new Response(r.body, {
        headers: {
          "Content-Type": "image/jpeg",
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      })
    : err("Photo unavailable", 404);
}
async function fileDelete(e: Env, key: string) {
  if (!storageReady(e) || !objectKey.test(key)) return false;
  const r = await fetch(
    e.SUPABASE_URL + "/storage/v1/object/obm-evidence/" + key,
    { method: "DELETE", headers: await storageHeaders(e) },
  );
  return r.ok;
}
const testJpeg =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwAooooA/9k=";
async function storageProbe(e: Env) {
  const b = Uint8Array.from(atob(testJpeg), (c) => c.charCodeAt(0)),
    key = uuid() + "-evidence.jpg";
  let uploaded = false;
  try {
    await fileUpload(e, new File([b], "test.jpg", { type: "image/jpeg" }), key);
    uploaded = true;
    const read = await fileRead(e, key);
    if (!read.ok) throw Error("Photo read failed");
    const out = new Uint8Array(await read.arrayBuffer());
    if (out.length !== b.length || !out.every((v, i) => v === b[i]))
      throw Error("Photo integrity check failed");
    const anon = await fetch(
      e.SUPABASE_URL + "/storage/v1/object/authenticated/obm-evidence/" + key,
      { headers: { apikey: e.SUPABASE_PUBLISHABLE_KEY! } },
    );
    if (anon.ok) throw Error("Photo privacy check failed");
    const publicRead = await fetch(
      e.SUPABASE_URL + "/storage/v1/object/public/obm-evidence/" + key,
    );
    if (publicRead.ok) throw Error("Photo public access check failed");
    if (!(await fileDelete(e, key))) throw Error("Photo cleanup failed");
    uploaded = false;
    const missing = await fetch(
      e.SUPABASE_URL +
        "/storage/v1/object/info/authenticated/obm-evidence/" +
        key +
        "?cacheNonce=" +
        uuid(),
      {
        headers: { ...(await storageHeaders(e)), "Cache-Control": "no-store" },
      },
    );
    if (
      missing.ok ||
      !(
        missing.status === 404 ||
        (missing.status === 400 &&
          /object not found|no such key/i.test(await missing.text()))
      )
    )
      throw Error("Photo cleanup verification failed");
    return json({
      ok: true,
      upload: true,
      download: true,
      private: true,
      removed: true,
    });
  } catch {
    if (uploaded)
      try {
        await fileDelete(e, key);
      } catch {}
    return err("Storage test failed", 502);
  }
}
const pub =
  "id,part_id,color,variant,material,quantity,total_g,resolution_g,confidence,created_at,round(total_g/quantity,8) AS weight_g";
const likePattern = (value: string) =>
  "%" + value.toLowerCase().replace(/[%_\\]/g, "\\$&") + "%";
const queueStates = [
  "all",
  "pending",
  "unidentified",
  "approved",
  "rejected",
  "withdrawn",
];
function parsePage(params: URLSearchParams, key: string) {
  const raw = params.get(key);
  if (!raw) return 1;
  const page = Number(raw);
  return /^\d+$/.test(raw) &&
    Number.isSafeInteger(page) &&
    page >= 1 &&
    page <= 20000
    ? page
    : null;
}
async function route(r: Request, e: Env) {
  const u = new URL(r.url),
    p = u.pathname,
    db = e.DB,
    m = r.method;
  if (p === "/api/v1" || p.startsWith("/api/v1/")) {
    const denied = await checkApiAccess(r,e);
    return denied ?? publicApi(r, db);
  }
  // Legacy public reads share the same protection; avoid a second unmetered API path.
  if (["/api/measurements","/api/catalog","/api/stats","/api/contributors","/api/export.json","/api/export.csv"].includes(p)) {
    const denied=await checkApiAccess(r,e);
    if (denied) return denied;
  }
  const origin = r.headers.get("Origin");
  if (
    m !== "GET" &&
    origin &&
    origin !== e.PUBLIC_ORIGIN &&
    !(e.LOCAL_DEV === "1" && /^http:\/\/localhost:\d+$/.test(origin))
  )
    return err("Origin denied", 403);
  if (p === "/api/keys/issue" || p === "/api/keys/revoke") return publicKeyAction(r,e);
  if (p === "/api/config")
    return json({
      siteKey: e.TURNSTILE_SITE_KEY ?? "",
      selfServiceKeys: issuanceReady(e),
      local: e.LOCAL_DEV === "1",
      photos: storageReady(e),
      license: "CC0-1.0",
    });
  if (p === "/api/measurements" && m === "GET") {
    const q = likePattern((u.searchParams.get("q") ?? "").trim().slice(0, 64)),
      color = (u.searchParams.get("color") ?? "").slice(0, 64);
    const data = await db
      .prepare(
        "SELECT " +
          pub +
          " FROM measurements WHERE status='approved' AND (lower(part_id) LIKE ? ESCAPE '\\' OR part_id IN(SELECT part_id FROM catalog WHERE lower(name_en) LIKE ? ESCAPE '\\' OR lower(name_ja) LIKE ? ESCAPE '\\')) AND (?='' OR color=?) ORDER BY part_id,color,created_at DESC LIMIT 500",
      )
      .bind(q, q, q, color, color)
      .all();
    return json(data.results);
  }
  if (p === "/api/catalog" && m === "GET") {
    const q = likePattern((u.searchParams.get("q") ?? "").trim().slice(0, 80));
    return json(
      (
        await db
          .prepare(
            "SELECT * FROM catalog WHERE lower(part_id) LIKE ? ESCAPE '\\' OR lower(name_en) LIKE ? ESCAPE '\\' OR lower(name_ja) LIKE ? ESCAPE '\\' ORDER BY part_id LIMIT 100",
          )
          .bind(q, q, q)
          .all()
      ).results,
    );
  }
  if (p === "/api/stats") {
    const row = await db
      .prepare(
        "SELECT count(*) AS measurements,count(DISTINCT part_id) AS parts FROM measurements WHERE status='approved'",
      )
      .first<any>();
    return json(
      row.measurements >= 100 ? { visible: true, ...row } : { visible: false },
    );
  }
  if (p === "/api/contributors") {
    const n = await db
      .prepare("SELECT count(*) AS n FROM measurements WHERE status='approved'")
      .first<any>();
    if (n.n < 100) return json([]);
    return json(
      (
        await db
          .prepare(
            "SELECT min(nickname) AS name FROM measurements WHERE status='approved' AND credit_key IS NOT NULL AND credit_key NOT IN(SELECT credit_key FROM credit_hidden) GROUP BY credit_key ORDER BY credit_key",
          )
          .all()
      ).results,
    );
  }
  if (p === "/api/export.json" || p === "/api/export.csv") {
    const rows = (
      await db
        .prepare(
          "SELECT " +
            pub +
            " FROM measurements WHERE status='approved' ORDER BY part_id,color,id",
        )
        .all()
    ).results;
    const fields = [
      "part_id",
      "color",
      "variant",
      "material",
      "quantity",
      "total_g",
      "resolution_g",
      "weight_g",
      "confidence",
      "created_at",
    ];
    const csv = [
      fields.join(","),
      ...rows.map((row) => fields.map((f) => csvCell(row[f])).join(",")),
    ].join("\r\n");
    return new Response(
      p.endsWith("csv")
        ? "\uFEFF" + csv
        : JSON.stringify({ license: "CC0-1.0", measurements: rows }, null, 2),
      {
        headers: {
          "Content-Type": p.endsWith("csv")
            ? "text/csv; charset=utf-8"
            : "application/json",
          "Content-Disposition":
            'attachment; filename="openbrickmass.' +
            (p.endsWith("csv") ? "csv" : "json") +
            '"',
          "Cache-Control": "no-store",
        },
      },
    );
  }
  if (p === "/api/unidentified" && m === "GET")
    return json(
      (
        await db
          .prepare(
            "SELECT id,color,quantity,total_g,resolution_g,created_at,part_photo_key IS NOT NULL AS has_photo FROM measurements WHERE status='unidentified' AND photo_cleared=1 LIMIT 50",
          )
          .all()
      ).results,
    );
  if (p.startsWith("/api/part-photo/") && m === "GET") {
    const id = p.split("/").pop();
    const row = await db
      .prepare(
        "SELECT part_photo_key FROM measurements WHERE id=? AND status='unidentified' AND photo_cleared=1",
      )
      .bind(id)
      .first<any>();
    return row?.part_photo_key
      ? fileRead(e, row.part_photo_key)
      : err("Not found", 404);
  }
  if (p === "/api/submit" && m === "POST") {
    if (Number(r.headers.get("Content-Length") ?? 0) > 3300000)
      return err("Payload too large", 413);
    const reader = r.body?.getReader();
    if (!reader) return err("Invalid body");
    let size = 0;
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 3300000) {
        await reader.cancel();
        return err("Payload too large", 413);
      }
      chunks.push(value);
    }
    const body = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.length;
    }
    const f = await new Response(body, {
      headers: { "Content-Type": r.headers.get("Content-Type") ?? "" },
    }).formData();
    const o = JSON.parse(String(f.get("data") ?? "{}"));
    const photo = f.get("part_photo"),
      proof = f.get("evidence");
    const hasPhoto = photo instanceof File && photo.size > 0;
    const v = validate(o, hasPhoto);
    if (!v.part && o.photo_public !== true)
      return err("Part photo publication consent required");
    for (const image of [photo, proof])
      if (
        image instanceof File &&
        image.size &&
        (image.type !== "image/jpeg" ||
          !jpegSafe(new Uint8Array(await image.arrayBuffer())))
      )
        return err("Invalid JPEG");
    if (!(await captcha(r, e, String(o.token ?? ""))))
      return err("Bot verification failed", 403);
    const rate = await rateKey(r, e);
    const n = await db
      .prepare("SELECT count(*) AS n FROM measurements WHERE rate_key=?")
      .bind(rate)
      .first<any>();
    if (n.n >= 20) return err("Daily limit reached", 429);
    const open = await db
      .prepare("SELECT value FROM settings WHERE key='submissions_open'")
      .first<any>();
    if (open.value !== "1") return err("Submissions paused", 503);
    if (!v.part) {
      const cap = await db
        .prepare(
          "SELECT count(*) AS n,(SELECT value FROM settings WHERE key='unknown_limit') AS lim FROM measurements WHERE status='unidentified'",
        )
        .first<any>();
      if (cap.n >= Number(cap.lim)) return err("Unknown part queue full", 409);
    }
    const dup = await db
      .prepare(
        "SELECT id FROM measurements WHERE rate_key=? AND part_id IS ? AND color=? AND quantity=? AND total_g=? AND status IN ('pending','unidentified','approved')",
      )
      .bind(rate, v.part || null, v.color, v.quantity, v.total)
      .first();
    if (dup && v.part) return err("Possible duplicate measurement", 409);
    const id = uuid(),
      secret = uuid() + uuid();
    let ph: string | null = null,
      ev: string | null = null;
    try {
      ph = hasPhoto ? await fileUpload(e, photo, id + "-part.jpg") : null;
      ev =
        proof instanceof File && proof.size
          ? await fileUpload(e, proof, id + "-evidence.jpg")
          : null;
      await db
        .prepare(
          "INSERT INTO measurements(id,part_id,color,variant,material,quantity,total_g,resolution_g,notes,nickname,credit_key,evidence_key,part_photo_key,manage_hash,rate_key,status,original,cc0) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,1)",
        )
        .bind(
          id,
          v.part || null,
          v.color,
          v.variant,
          v.material,
          v.quantity,
          v.total,
          v.resolution,
          v.notes,
          v.nickname || null,
          v.nickname ? normalizeName(v.nickname) : null,
          ev,
          ph,
          await sha(secret),
          rate,
          v.part ? "pending" : "unidentified",
        )
        .run();
      return json(
        { id, secret, status: v.part ? "pending" : "unidentified" },
        201,
      );
    } catch (ex) {
      for (const key of [ph, ev])
        if (key)
          try {
            await fileDelete(e, key);
          } catch {}
      throw ex;
    }
  }
  if (p === "/api/status" && m === "POST") {
    const o: any = await r.json();
    const row = await db
      .prepare(
        "SELECT id,status,review_note FROM measurements WHERE id=? AND manage_hash=?",
      )
      .bind(String(o.id), await sha(String(o.secret)))
      .first();
    return row ? json(row) : err("Not found", 404);
  }
  if (p === "/api/withdraw-credit" && m === "POST") {
    const o: any = await r.json();
    const result = await db
      .prepare(
        "UPDATE measurements SET nickname=NULL,credit_key=NULL WHERE id=? AND manage_hash=?",
      )
      .bind(String(o.id), await sha(String(o.secret)))
      .run();
    return result.meta.changes ? json({ ok: true }) : err("Not found", 404);
  }
  if ((p === "/api/propose" || p === "/api/report") && m === "POST") {
    const o: any = await r.json();
    if (!(await captcha(r, e, String(o.token ?? ""))))
      return err("Bot verification failed", 403);
    const rate = await rateKey(r, e);
    const id = String(o.id ?? "");
    const row = await db
      .prepare("SELECT status,photo_cleared FROM measurements WHERE id=?")
      .bind(id)
      .first<any>();
    if (!row) return err("Not found", 404);
    const table = p.endsWith("propose") ? "proposals" : "reports";
    const limit = await db
      .prepare("SELECT count(*) AS n FROM " + table + " WHERE rate_key=?")
      .bind(rate)
      .first<any>();
    if (limit.n >= 20) return err("Daily limit reached", 429);
    if (table === "proposals") {
      if (
        row.status !== "unidentified" ||
        row.photo_cleared !== 1 ||
        !partPattern.test(String(o.part_id ?? ""))
      )
        return err("Invalid proposal");
      await db
        .prepare(
          "INSERT INTO proposals(id,measurement_id,part_id,rate_key) VALUES(?,?,?,?)",
        )
        .bind(uuid(), id, String(o.part_id).toLowerCase(), rate)
        .run();
    } else {
      if (
        row.status !== "approved" ||
        !String(o.reason ?? "").trim() ||
        String(o.reason).length > 500
      )
        return err("Invalid report");
      await db
        .prepare(
          "INSERT INTO reports(id,measurement_id,reason,rate_key) VALUES(?,?,?,?)",
        )
        .bind(uuid(), id, String(o.reason), rate)
        .run();
    }
    return json({ ok: true });
  }
  if (p.startsWith("/api/admin")) {
    const supplied = r.headers.get("X-OBM-Staff-Token");
    let source: string | undefined;
    const now = Math.floor(Date.now() / 600000) * 600;
    if (supplied) {
      if (!e.RATE_SECRET && e.LOCAL_DEV !== "1")
        return err("Authentication unavailable", 503);
      source = await sha(
        (e.RATE_SECRET ?? "local") +
          "|staff|" +
          (r.headers.get("CF-Connecting-IP") ?? "unknown"),
      );
      const attempt = await db
        .prepare(
          "INSERT INTO staff_attempts(source_hash,window_start,failures) VALUES(?,?,1) ON CONFLICT(source_hash) DO UPDATE SET failures=CASE WHEN window_start=excluded.window_start THEN min(failures+1,6) ELSE 1 END,window_start=excluded.window_start RETURNING failures",
        )
        .bind(source, now)
        .first<{ failures: number }>();
      if (!attempt || attempt.failures > 5)
        return err("Too many failed attempts; try again after 10 minutes", 429);
    }
    const actor = await staff(r, e);
    if (!actor) return err("Forbidden", 403);
    if (source)
      await db
        .prepare("DELETE FROM staff_attempts WHERE source_hash=?")
        .bind(source)
        .run();
    if (p === "/api/admin/me") return json(actor);
    if (p === "/api/admin/api-keys") return manageApiKeys(r,db,actor.role);
    if (p === "/api/admin/storage-test" && m === "POST") {
      if (actor.role !== "owner") return err("Forbidden", 403);
      const paused = await db
        .prepare("SELECT value FROM settings WHERE key='submissions_open'")
        .first<{ value: string }>();
      if (paused?.value !== "0")
        return err("Pause submissions before storage test", 409);
      return storageProbe(e);
    }
    if (p === "/api/admin/queue" && m === "GET") {
      const state = u.searchParams.get("status") ?? "all";
      const page = parsePage(u.searchParams, "page");
      const reportPage = parsePage(u.searchParams, "report_page");
      const size = 25;
      if (!queueStates.includes(state) || page === null || reportPage === null)
        return err("Invalid queue page or status");
      const where = state === "all" ? "" : " WHERE status=?";
      const args = state === "all" ? [] : [state];
      const pulled = (
        await db
          .prepare(
            "SELECT " +
              pub +
              ",status,notes,nickname,photo_cleared,part_photo_key IS NOT NULL AS has_part_photo,evidence_key IS NOT NULL AS has_evidence FROM measurements" +
              where +
              " ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?",
          )
          .bind(...args, size + 1, (page - 1) * size)
          .all()
      ).results;
      const measurements = pulled.slice(0, size);
      const ids = measurements.map((row) => String(row.id));
      const proposals = ids.length
        ? (
            await db
              .prepare(
                "SELECT measurement_id,part_id,COUNT(*) AS n FROM proposals WHERE measurement_id IN (" +
                  ids.map(() => "?").join(",") +
                  ") GROUP BY measurement_id,part_id",
              )
              .bind(...ids)
              .all()
          ).results
        : [];
      const pulledReports = (
        await db
          .prepare(
            "SELECT id,measurement_id,reason,status FROM reports WHERE status='open' ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?",
          )
          .bind(size + 1, (reportPage - 1) * size)
          .all()
      ).results;
      const settings = ["owner", "admin"].includes(actor.role)
        ? (
            await db
              .prepare(
                "SELECT key,value FROM settings WHERE key IN ('unknown_limit','submissions_open')",
              )
              .all()
          ).results
        : [];
      return json({
        role: actor.role,
        measurements,
        proposals,
        reports: pulledReports.slice(0, size),
        page,
        pageSize: size,
        hasNext: pulled.length > size,
        reportPage,
        reportsHasNext: pulledReports.length > size,
        settings: Object.fromEntries(
          settings.map((row) => [row.key, row.value]),
        ),
      });
    }
    if (p === "/api/admin/photo") {
      const row = await db
        .prepare(
          "SELECT part_photo_key,evidence_key FROM measurements WHERE id=?",
        )
        .bind(u.searchParams.get("id"))
        .first<any>();
      const key =
        u.searchParams.get("type") === "part"
          ? row?.part_photo_key
          : row?.evidence_key;
      return key ? fileRead(e, key) : err("Not found", 404);
    }
    if (p === "/api/admin/action" && m === "POST") {
      const o: any = await r.json();
      const id = String(o.id ?? ""),
        action = String(o.action ?? ""),
        note = String(o.note ?? "").slice(0, 500);
      let stmt: D1PreparedStatement;
      if (action === "publish_photo") {
        if (!canReview(actor.role)) return err("Forbidden", 403);
        stmt = db
          .prepare(
            "UPDATE measurements SET photo_cleared=1 WHERE id=? AND status='unidentified' AND part_photo_key IS NOT NULL",
          )
          .bind(id);
      } else if (action === "identify") {
        if (!partPattern.test(String(o.part_id ?? "")))
          return err("Invalid part number");
        stmt = db
          .prepare(
            "UPDATE measurements SET part_id=?,status='pending' WHERE id=? AND status='unidentified' AND photo_cleared=1",
          )
          .bind(String(o.part_id).toLowerCase(), id);
      } else if (["approve", "reject", "withdraw"].includes(action)) {
        if (!canReview(actor.role)) return err("Forbidden", 403);
        const state =
          action === "approve"
            ? "approved"
            : action === "reject"
              ? "rejected"
              : "withdrawn";
        stmt = db
          .prepare(
            "UPDATE measurements SET status=?,confidence=CASE WHEN evidence_key IS NULL THEN 1 ELSE 2 END,reviewed_by=?,review_note=?,reviewed_at=CURRENT_TIMESTAMP WHERE id=? AND ((?='approved' AND status='pending' AND part_id IS NOT NULL) OR (?='rejected' AND status IN('pending','unidentified')) OR (?='withdrawn' AND status='approved'))",
          )
          .bind(state, actor.email, note, id, state, state, state);
      } else if (action === "close_report") {
        if (!canReview(actor.role)) return err("Forbidden", 403);
        stmt = db
          .prepare(
            "UPDATE reports SET status='closed' WHERE id=? AND status='open'",
          )
          .bind(id);
      } else if (action === "hide_credit") {
        if (!canReview(actor.role)) return err("Forbidden", 403);
        stmt = db
          .prepare(
            "INSERT OR IGNORE INTO credit_hidden(credit_key) SELECT credit_key FROM measurements WHERE id=? AND credit_key IS NOT NULL",
          )
          .bind(id);
      } else if (action === "settings") {
        if (!["owner", "admin"].includes(actor.role))
          return err("Forbidden", 403);
        const k = String(o.key),
          v = String(o.value);
        if (
          !(
            (k === "unknown_limit" && /^\d+$/.test(v) && Number(v) <= 500) ||
            (k === "submissions_open" && ["0", "1"].includes(v))
          )
        )
          return err("Invalid setting");
        stmt = db.prepare("UPDATE settings SET value=? WHERE key=?").bind(v, k);
      } else if (action === "staff") {
        if (actor.role !== "owner") return err("Forbidden", 403);
        const email = String(o.email ?? "")
            .toLowerCase()
            .trim(),
          role = String(o.role);
        if (
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
          email.length > 254 ||
          !["admin", "moderator", "verifier", "remove"].includes(role) ||
          email ===
            (e.OWNER_EMAIL ?? "owner@openbrickmass.invalid").toLowerCase()
        )
          return err("Invalid staff");
        const audit = db
          .prepare(
            "INSERT INTO audit_logs(actor,action,target,details) VALUES(?,?,?,?)",
          )
          .bind(
            actor.email,
            role === "remove" ? "staff_revoke" : "staff_issue",
            email,
            role,
          );
        if (role === "remove") {
          await db.batch([
            db
              .prepare("DELETE FROM staff_credentials WHERE email=?")
              .bind(email),
            db.prepare("DELETE FROM staff WHERE email=?").bind(email),
            audit,
          ]);
          return json({ ok: true });
        }
        const token = staffToken();
        await db.batch([
          db
            .prepare(
              "INSERT INTO staff(email,role) VALUES(?,?) ON CONFLICT(email) DO UPDATE SET role=excluded.role",
            )
            .bind(email, role),
          db
            .prepare(
              "INSERT INTO staff_credentials(email,token_hash) VALUES(?,?) ON CONFLICT(email) DO UPDATE SET token_hash=excluded.token_hash,created_at=CURRENT_TIMESTAMP",
            )
            .bind(email, await sha(token)),
          audit,
        ]);
        return json({ ok: true, token });
      } else return err("Invalid action");
      const result = await db.batch([
        stmt,
        db
          .prepare(
            "INSERT INTO audit_logs(actor,action,target,details) VALUES(?,?,?,?)",
          )
          .bind(actor.email, action, id, note),
      ]);
      return result[0].meta.changes
        ? json({ ok: true })
        : err("No eligible record", 409);
    }
    if (p === "/api/admin/logs" && ["owner", "admin"].includes(actor.role))
      return json(
        (
          await db
            .prepare("SELECT * FROM audit_logs ORDER BY id DESC LIMIT 300")
            .all()
        ).results,
      );
  }
  return err("Not found", 404);
}
export default {
  async scheduled(_event: ScheduledController, e: Env) {
    await cleanSelfServiceKeys(e);
  },
  async fetch(r: Request, e: Env) {
    try {
      return await route(r, e);
    } catch (ex) {
      const message = ex instanceof Error ? ex.message : "Error";
      if (
        /Invalid|consent|required|too long|queue full|duplicate|not configured|upload failed|UNIQUE constraint/i.test(
          message,
        )
      )
        return err(message.slice(0, 180));
      console.error("Request failed");
      return err("Request could not be completed", 500);
    }
  },
};
