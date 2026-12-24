type Limiter = {limit(input: {key: string}): Promise<{success: boolean}>};
export interface ApiAccessEnv {
  DB: D1Database;
  RATE_SECRET?: string;
  LOCAL_DEV?: string;
  API_IP_LIMIT?: Limiter;
  API_ANON_LIMIT?: Limiter;
  API_KEY_LIMIT?: Limiter;
  API_SHARED_LIMIT?: Limiter;
}
export const keyHeader = "X-OBM-API-Key";
const tokenPattern = /^obm_[a-f0-9]{64}$/;
const hex = (bytes: Uint8Array) => Array.from(bytes, n => n.toString(16).padStart(2,"0")).join("");
async function hash(text: string) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}
function response(code: string, message: string, status: number) {
  return Response.json({error:{code,message}}, {status, headers:{
    "Access-Control-Allow-Origin":"*", "Access-Control-Allow-Methods":"GET, OPTIONS",
    "Access-Control-Allow-Headers":"If-None-Match, X-OBM-API-Key",
    "Access-Control-Expose-Headers":"ETag, Retry-After",
    "Cache-Control":"no-store", "X-Content-Type-Options":"nosniff",
    ...(status===429?{"Retry-After":"60"}:{})
  }});
}
const limited = () => response("rate_limited","Too many requests; retry after 60 seconds.",429);
const invalid = () => response("invalid_api_key","Invalid or revoked API key.",401);
const unavailable = () => response("service_unavailable","Public API temporarily unavailable.",503);

/** Return a denial, or null to continue. No public read performs a database write. */
export async function checkApiAccess(r: Request, e: ApiAccessEnv): Promise<Response|null> {
  // Production must have all native bindings. Only isolated local development can bypass.
  const bindings = [e.API_IP_LIMIT,e.API_ANON_LIMIT,e.API_KEY_LIMIT,e.API_SHARED_LIMIT];
  const local = e.LOCAL_DEV==="1" && new URL(r.url).hostname==="localhost";
  if (bindings.some(b=>!b) || !e.RATE_SECRET) {
    if (!(local && bindings.every(b=>!b))) return unavailable();
  }
  try {
    if (bindings.every(Boolean)) {
      // Never use an arbitrary user-supplied forwarding header; CF sets this at ingress.
      const source = await hash((e.RATE_SECRET ?? "")+"|public-api|"+(r.headers.get("CF-Connecting-IP")??"unknown"));
      // Source and shared location limit before any D1 work, including invalid credentials.
      if (!(await e.API_SHARED_LIMIT!.limit({key:"public-api-v1"})).success) return limited();
      if (!(await e.API_IP_LIMIT!.limit({key:source})).success) return limited();
      const token=r.headers.get(keyHeader);
      if (token===null) {
        return (await e.API_ANON_LIMIT!.limit({key:source})).success?null:limited();
      }
    } else if (r.headers.get(keyHeader)===null) return null;
    const token=r.headers.get(keyHeader);
    if (!token || !tokenPattern.test(token)) return invalid();
    const digest=await hash(token);
    const row=await e.DB.prepare("SELECT id FROM public_api_keys WHERE token_hash=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>CURRENT_TIMESTAMP)").bind(digest).first<{id:string}>();
    if (!row) return invalid();
    if (e.API_KEY_LIMIT && !(await e.API_KEY_LIMIT.limit({key:row.id})).success) return limited();
    return null;
  } catch { return unavailable(); }
}
const adminJson = (data:unknown,status=200) => Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
/** Called only after existing staff authentication; never returns stored hashes. */
export async function manageApiKeys(r:Request, db:D1Database, role:string) {
  if (!["owner","admin"].includes(role)) return adminJson({error:"Forbidden"},403);
  const u=new URL(r.url);
  if (r.method==="GET") {
    const after=u.searchParams.get("after")??"";
    if(after && !/^[a-f0-9-]{36}$/.test(after)) return adminJson({error:"Invalid cursor"},400);
    const rows=(await db.prepare("SELECT id,label,created_at,revoked_at,issued_via,expires_at FROM public_api_keys WHERE id>? ORDER BY id LIMIT 101").bind(after).all<{id:string}>()).results;
    const page=rows.slice(0,100);
    return adminJson({keys:page,next_cursor:rows.length>100?page.at(-1)!.id:null});
  }
  if (r.method!=="POST") return adminJson({error:"Method not allowed"},405);
  let body:any;
  try { const raw=await r.text(); if(raw.length>2048) return adminJson({error:"Request too large"},413); body=JSON.parse(raw); }
  catch {return adminJson({error:"Invalid JSON"},400);}
  if (body?.action==="issue") {
    const label=typeof body.label==="string"?body.label.trim():"";
    if (!label || label.length>80 || /[\x00-\x1f\x7f]/.test(label)) return adminJson({error:"Invalid label"},400);
    const token="obm_"+hex(crypto.getRandomValues(new Uint8Array(32))), id=crypto.randomUUID();
    const result=await db.prepare("INSERT INTO public_api_keys(id,token_hash,label) SELECT ?,?,? WHERE (SELECT count(*) FROM public_api_keys WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at>CURRENT_TIMESTAMP))<1000").bind(id,await hash(token),label).run();
    if (!result.meta.changes) return adminJson({error:"Active key capacity reached"},409);
    return adminJson({id,label,api_key:token},201);
  }
  if (body?.action==="revoke" && typeof body.id==="string" && /^[a-f0-9-]{36}$/.test(body.id)) {
    const result=await db.prepare("UPDATE public_api_keys SET revoked_at=CURRENT_TIMESTAMP WHERE id=? AND revoked_at IS NULL").bind(body.id).run();
    return result.meta.changes?adminJson({ok:true}):adminJson({error:"No active key"},404);
  }
  return adminJson({error:"Invalid action"},400);
}
