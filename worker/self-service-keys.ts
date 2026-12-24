import type { ApiAccessEnv } from "./api-access.ts";
type Limiter = {limit(input: {key:string}): Promise<{success:boolean}>};
export interface SelfServiceEnv extends ApiAccessEnv {
  PUBLIC_ORIGIN: string;
  TURNSTILE_SECRET?: string;
  TURNSTILE_SITE_KEY?: string;
  PUBLIC_KEY_ISSUANCE_ENABLED?: string;
  API_ISSUE_IP_LIMIT?: Limiter;
  API_ISSUE_SHARED_LIMIT?: Limiter;
}
export const ISSUE_LIMITS = {perSourceDaily:2, globalDaily:100, activeSelf:900, activeTotal:1000, days:90};
const action = "api_key_issue";
const hex = (bytes:Uint8Array) => Array.from(bytes,n=>n.toString(16).padStart(2,"0")).join("");
const enc = new TextEncoder();
const hash = async (s:string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(s))));
const sqlDate = (d:Date) => d.toISOString().slice(0,19).replace("T"," ");
const json = (v:unknown,status=200,retry?:number) => Response.json(v,{status,headers:{
  "Cache-Control":"no-store","X-Content-Type-Options":"nosniff",
  ...(retry?{"Retry-After":String(retry)}:{})
}});
const error = (code:string,status:number,retry?:number) => json({error:code},status,retry);
const gateReady = (e:SelfServiceEnv) => !!(e.RATE_SECRET && e.API_ISSUE_IP_LIMIT && e.API_ISSUE_SHARED_LIMIT);
export const issuanceReady = (e:SelfServiceEnv) =>
  e.PUBLIC_KEY_ISSUANCE_ENABLED==="1" && gateReady(e) && !!(e.TURNSTILE_SECRET && e.TURNSTILE_SITE_KEY);

// Treat IPv6 privacy-address rotation within a /64 as one network source.
// CF-Connecting-IP is supplied by Cloudflare ingress; never trust X-Forwarded-For.
export function sourceNetwork(ip:string|null):string|null {
  if(!ip || ip.length>64) return null;
  if(/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)){
    const octets=ip.split(".").map(Number);
    return octets.every(v=>v>=0&&v<=255)?octets.join("."):null;
  }
  if(!ip.includes(":") || /[^0-9a-fA-F:.]/.test(ip)) return null;
  try {
    const normalized=new URL("http://["+ip+"]/").hostname.slice(1,-1);
    const [left,right]=normalized.split("::");
    const a=left?left.split(":"):[], b=right?right.split(":"):[];
    const groups=(right===undefined?a:[...a,...Array(8-a.length-b.length).fill("0"),...b]).map(x=>parseInt(x,16));
    if(groups.length!==8 || groups.some(x=>!Number.isInteger(x)||x<0||x>65535)) return null;
    if(groups.slice(0,5).every(x=>x===0)&&groups[5]===65535){
      return [groups[6]>>8,groups[6]&255,groups[7]>>8,groups[7]&255].join(".");
    }
    return groups.slice(0,4).map(x=>x.toString(16)).join(":")+"::/64";
  } catch {return null;}
}
async function sourceDigest(secret:string,day:string,network:string) {
  const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return hex(new Uint8Array(await crypto.subtle.sign("HMAC",key,enc.encode("obm-key-issuance|"+day+"|"+network))));
}
// Cap body before parsing, including chunked requests with no Content-Length.
async function boundedJson(r:Request):Promise<any> {
  if(r.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase()!=="application/json") throw Error("invalid");
  if(Number(r.headers.get("Content-Length")??0)>4096 || !r.body) throw Error("invalid");
  const reader=r.body.getReader(), chunks:Uint8Array[]=[];
  let size=0;
  for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    size+=value.length;
    if(size>4096){await reader.cancel();throw Error("invalid");}
    chunks.push(value);
  }
  const bytes=new Uint8Array(size);let offset=0;
  for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
export async function verifyIssueChallenge(e:SelfServiceEnv,token:string,requestFetch:typeof fetch=fetch) {
  try {
    const res=await requestFetch("https://challenges.cloudflare.com/turnstile/v0/siteverify",{
      // The production compatibility date predates fetch_redirect_error. Manual
      // prevents forwarding the secret/token and non-2xx below rejects redirects.
      method:"POST", redirect:"manual", signal:AbortSignal.timeout(8000),
      headers:{"Content-Type":"application/x-www-form-urlencoded"},
      body:new URLSearchParams({secret:e.TURNSTILE_SECRET??"",response:token})
    });
    if(!res.ok)return false;
    const v:any=await res.json();
    return v.success===true && v.hostname===new URL(e.PUBLIC_ORIGIN).hostname && v.action===action;
  }catch{return false;}
}
export async function cleanSelfServiceKeys(e:SelfServiceEnv) {
  const yesterday=new Date(Date.now()-86400000).toISOString().slice(0,10);
  await e.DB.batch([
    e.DB.prepare("DELETE FROM public_api_key_issuance WHERE day<?").bind(yesterday),
    e.DB.prepare("DELETE FROM public_api_keys WHERE issued_via='self' AND (expires_at<=datetime('now','-30 days') OR revoked_at<=datetime('now','-30 days'))")
  ]);
}

/** Public same-origin POST only; no accounts, raw IPs, email, labels or raw tokens stored. */
export async function publicKeyAction(r:Request,e:SelfServiceEnv,verify=verifyIssueChallenge):Promise<Response>{
  const issue=new URL(r.url).pathname==="/api/keys/issue";
  if(r.method!=="POST")return error("method_not_allowed",405);
  if(r.headers.get("Origin")!==e.PUBLIC_ORIGIN)return error("origin_denied",403);
  if(!gateReady(e) || (issue&&!issuanceReady(e)))return error("service_unavailable",503);
  const network=sourceNetwork(r.headers.get("CF-Connecting-IP"));
  if(!network)return error("service_unavailable",503);
  const now=new Date(), day=now.toISOString().slice(0,10);
  try {
    const source=await sourceDigest(e.RATE_SECRET!,day,network);
    if(!(await e.API_ISSUE_SHARED_LIMIT!.limit({key:"public-key-actions"})).success ||
       !(await e.API_ISSUE_IP_LIMIT!.limit({key:source})).success)return error("rate_limited",429,60);
    let body:any;
    try {body=await boundedJson(r);}catch{return error("invalid_request",400);}
    if(!body || typeof body!=="object" || Array.isArray(body))return error("invalid_request",400);
    if(!issue){
      const token=r.headers.get("X-OBM-API-Key")??"";
      if(Object.keys(body).length || !/^obm_[a-f0-9]{64}$/.test(token))return error("invalid_request",400);
      // Only self-issued keys, and only proof of possession; idempotent.
      await e.DB.prepare("UPDATE public_api_keys SET revoked_at=CURRENT_TIMESTAMP WHERE token_hash=? AND issued_via='self' AND revoked_at IS NULL").bind(await hash(token)).run();
      return json({ok:true});
    }
    const token=body.token;
    if(Object.keys(body).length!==1 || typeof token!=="string" || !token || token.length>2048)return error("invalid_request",400);
    if(!await verify(e,token))return error("bot_verification_failed",403);

    const id=crypto.randomUUID(), key="obm_"+hex(crypto.getRandomValues(new Uint8Array(32)));
    const expires=new Date(now.getTime()+ISSUE_LIMITS.days*86400000), expiry=sqlDate(expires);
    const challenge=await hash(token);
    // One transaction: quota predicates and unique replay digest are evaluated
    // on the same primary DB state as issuance. A failed insert never creates a key.
    const results=await e.DB.batch([
      e.DB.prepare(`INSERT OR IGNORE INTO public_api_key_issuance(id,day,source_hash,challenge_hash)
        SELECT ?,?,?,?
        WHERE (SELECT count(*) FROM public_api_key_issuance WHERE day=? AND source_hash=?)<?
          AND (SELECT count(*) FROM public_api_key_issuance WHERE day=?)<?
          AND (SELECT count(*) FROM public_api_keys WHERE issued_via='self' AND revoked_at IS NULL AND expires_at>CURRENT_TIMESTAMP)<?
          AND (SELECT count(*) FROM public_api_keys WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at>CURRENT_TIMESTAMP))<?`)
        .bind(id,day,source,challenge,day,source,ISSUE_LIMITS.perSourceDaily,day,ISSUE_LIMITS.globalDaily,ISSUE_LIMITS.activeSelf,ISSUE_LIMITS.activeTotal),
      e.DB.prepare(`INSERT INTO public_api_keys(id,token_hash,label,issued_via,expires_at)
        SELECT ?,?,'Self-service key','self',? WHERE EXISTS(SELECT 1 FROM public_api_key_issuance WHERE id=?)`)
        .bind(id,await hash(key),expiry,id)
    ]);
    if(results[1].meta.changes!==1)return error("issuance_limit_or_replay",429,3600);
    return json({api_key:key,expires_at:expires.toISOString()},201);
  }catch{return error("service_unavailable",503);}
}
