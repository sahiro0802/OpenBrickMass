import { partPattern } from "./core.ts";

const schemaVersion = 1;
const license = "CC0-1.0";
const defaultLimit = 100;
const maxLimit = 200;
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "If-None-Match, X-OBM-API-Key",
  "Access-Control-Expose-Headers": "ETag, Retry-After",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

function json(value: unknown, status = 200, extra: Record<string, string> = {}) {
  return Response.json(value, { status, headers: { ...headers, ...extra } });
}
function error(code: string, message: string, status = 400) {
  return json({ error: { code, message } }, status);
}
type State = { epoch: string; revision: number };
type Measurement = {
  id: string; part_id: string; color: string; variant: string; material: string;
  quantity: number; total_g: number; resolution_g: number; weight_g: number;
  confidence: number; created_at: string;
};
type ChangeRow = State & {
  change_id: string | null; change_revision: number | null;
} & Partial<Measurement>;
const publicFields = "m.id,m.part_id,m.color,m.variant,m.material,m.quantity,m.total_g,m.resolution_g,m.confidence,m.created_at,round(m.total_g/m.quantity,8) AS weight_g";
const stateSql = "SELECT epoch,revision FROM public_dataset_state WHERE singleton=1";
const versionOf = ({ epoch, revision }: State) => epoch + ":" + revision;
function parseVersion(value: string): State | null {
  const match = /^([a-f0-9]{32}):(0|[1-9]\d*)$/.exec(value);
  if (!match) return null;
  const revision = Number(match[2]);
  return Number.isSafeInteger(revision) ? { epoch: match[1], revision } : null;
}
function limitOf(params: URLSearchParams) {
  const raw = params.get("limit");
  if (raw === null) return defaultLimit;
  if (!/^[1-9]\d*$/.test(raw)) return null;
  const limit = Number(raw);
  return Number.isSafeInteger(limit) && limit <= maxLimit ? limit : null;
}
function idValid(id: string) {
  return id.length > 0 && id.length <= 128 && !/[\x00-\x1f\x7f]/.test(id);
}
function parseCursor(value: string): { revision: number; id: string } | null {
  const colon = value.indexOf(":");
  if (colon < 1) return null;
  const raw = value.slice(0, colon), id = value.slice(colon + 1);
  const revision = Number(raw);
  return /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(revision) && idValid(id)
    ? { revision, id } : null;
}
function measurement(row: Partial<Measurement>): Measurement {
  // Explicit allowlist: never serialize a joined database row directly.
  return {
    id: row.id!, part_id: row.part_id!, color: row.color!, variant: row.variant!,
    material: row.material!, quantity: row.quantity!, total_g: row.total_g!,
    resolution_g: row.resolution_g!, weight_g: row.weight_g!,
    confidence: row.confidence!, created_at: row.created_at!,
  };
}
function duplicateParams(params: URLSearchParams) {
  return [...new Set(params.keys())].some(key => params.getAll(key).length > 1);
}

async function route(request: Request, db: D1Database) {
  const url = new URL(request.url), path = url.pathname, params = url.searchParams;
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers });
  if (request.method !== "GET")
    return json({ error: { code:"method_not_allowed", message:"Use GET." } }, 405, { Allow: "GET, OPTIONS" });
  if (duplicateParams(params)) return error("invalid_parameter", "Duplicate query parameters.");
  if (path === "/api/v1/health") {
    const state = await db.prepare(stateSql).first<State>();
    if (!state) throw new Error("Dataset not initialized.");
    return json({ status: "ok", schema_version: schemaVersion });
  }
  if (path === "/api/v1/dataset/version") {
    const state = await db.prepare(stateSql).first<State>();
    if (!state) throw new Error("Dataset not initialized.");
    const version = versionOf(state), etag = '"' + version + '"';
    const cacheHeaders = { ...headers, ETag: etag, "Cache-Control": "no-cache" };
    if (request.headers.get("If-None-Match")?.split(",").some(tag => {
      const normalized = tag.trim().replace(/^W\//, "");
      return normalized === etag || normalized === "*";
    }))
      return new Response(null, { status: 304, headers: cacheHeaders });
    // No global counts: the existing 100-approved statistics gate is preserved.
    return json({ schema_version: schemaVersion, version, license }, 200, cacheHeaders);
  }
  if (path === "/api/v1/dataset/changes") {
    const rawSince = params.get("since"), rawTarget = params.get("target");
    const rawCursor = params.get("cursor");
    const since = rawSince === null ? null : parseVersion(rawSince);
    const target = rawTarget === null ? null : parseVersion(rawTarget);
    const cursor = rawCursor === null ? null : parseCursor(rawCursor);
    const limit = limitOf(params);
    if ((rawSince !== null && !since) || (rawTarget !== null && !target) ||
        (rawCursor !== null && (!cursor || !target)) || limit === null ||
        (cursor && (cursor.revision <= (since?.revision ?? 0) || cursor.revision > target!.revision)))
      return error("invalid_parameter", "Invalid version, cursor or limit (1–200).");
    const base = since?.revision ?? 0, after = cursor?.revision ?? base;
    // One SQLite statement reads the state and page together. Never mix revisions.
    // Latest-state tombstones prevent withdrawn contents from being returned.
    const result = await db.prepare(`
      WITH state AS (${stateSql}), page AS (
        SELECT c.measurement_id,c.revision FROM public_dataset_changes c, state s
        WHERE c.revision>? AND c.revision<=s.revision
          AND (c.revision,c.measurement_id)>(?,?)
          AND (? IS NULL OR (?=s.epoch AND ?=s.revision))
          AND (? IS NULL OR (?=s.epoch AND ?<=s.revision))
        ORDER BY c.revision,c.measurement_id LIMIT ?
      )
      SELECT s.epoch,s.revision,p.measurement_id AS change_id,p.revision AS change_revision,${publicFields}
      FROM state s LEFT JOIN page p ON 1=1
      LEFT JOIN measurements m ON m.id=p.measurement_id AND m.status='approved' AND m.part_id IS NOT NULL
      ORDER BY p.revision,p.measurement_id`
    ).bind(base, after, cursor?.id ?? "",
      target?.epoch ?? null, target?.epoch ?? null, target?.revision ?? null,
      since?.epoch ?? null, since?.epoch ?? null, since?.revision ?? null, limit+1).all<ChangeRow>();
    const state = result.results[0];
    if (!state) throw new Error("Dataset not initialized.");
    const version = versionOf(state);
    if (since && (since.epoch !== state.epoch || since.revision > state.revision))
      return json({ error: { code: "reset_required", message: "Reset the local dataset and request a full sync." }, version }, 409);
    if (target && versionOf(target) !== version)
      return json({ error: { code: "dataset_changed", message: "Discard the staged page data and retry from your last committed version." }, version }, 409);
    const rows = result.results.filter(row => row.change_id !== null);
    const hasMore = rows.length > limit, page = rows.slice(0,limit);
    const last = page.at(-1);
    return json({
      schema_version: schemaVersion, license, since: rawSince, version,
      changes: page.map(row => row.id != null
        ? { op: "upsert", measurement: measurement(row) }
        : { op: "delete", id: row.change_id }),
      next_cursor: hasMore && last ? last.change_revision + ":" + last.change_id : null,
    });
  }
  if (path === "/api/v1/stats") {
    const row = await db.prepare("SELECT count(*) AS measurements,count(DISTINCT part_id) AS parts FROM measurements WHERE status='approved'").first<{measurements:number;parts:number}>();
    if (!row) throw new Error("Statistics unavailable.");
    return json(row.measurements >= 100 ? {visible:true,...row} : {visible:false});
  }
  if (path === "/api/v1/parts") {
    const limit = limitOf(params), after = params.get("after") ?? "";
    if (limit === null || (after && !partPattern.test(after)))
      return error("invalid_parameter", "Invalid part cursor or limit (1–200).");
    const rows = (await db.prepare(
      "SELECT DISTINCT part_id FROM measurements WHERE status='approved' AND part_id IS NOT NULL AND part_id>? ORDER BY part_id LIMIT ?"
    ).bind(after,limit+1).all<{part_id:string}>()).results;
    const page = rows.slice(0, limit);
    return json({schema_version:schemaVersion,license,parts:page.map(r=>r.part_id),
      next_cursor:rows.length>limit ? page.at(-1)!.part_id : null});
  }
  const partMatch = /^\/api\/v1\/parts\/([^/]+)$/.exec(path);
  if (partMatch) {
    let part: string;
    try { part = decodeURIComponent(partMatch[1]).toLowerCase(); }
    catch { return error("invalid_parameter","Invalid part number."); }
    const limit = limitOf(params), after = params.get("after") ?? "";
    if (!partPattern.test(part) || limit===null || (after && !idValid(after)))
      return error("invalid_parameter","Invalid part number, cursor or limit (1–200).");
    const rows = (await db.prepare(`SELECT ${publicFields} FROM measurements m
      WHERE m.status='approved' AND m.part_id=? AND m.id>? ORDER BY m.id LIMIT ?`
    ).bind(part,after,limit+1).all<Measurement>()).results;
    if (!rows.length && !after) return error("part_not_found","No approved measurements for this part.",404);
    const page = rows.slice(0,limit);
    return json({schema_version:schemaVersion,license,part_id:part,measurements:page.map(measurement),
      next_cursor:rows.length>limit ? page.at(-1)!.id : null});
  }
  return error("not_found","Unknown API v1 endpoint.",404);
}

/** Public, read-only API. Keep error details out of public responses. */
export async function publicApi(request: Request, db: D1Database): Promise<Response> {
  try { return await route(request, db); }
  catch {
    console.error("Public dataset request failed");
    return error("service_unavailable","Public dataset is temporarily unavailable.",503);
  }
}
