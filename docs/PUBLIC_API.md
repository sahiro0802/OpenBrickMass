# OpenBrickMass Public API v1 / 公開API
Read-only, anonymous or optional free-key access to approved, independently measured weights.
Production base URL: `https://openbrickmass.pages.dev/api/v1`.
The existing website endpoints remain compatible. The public data is CC0-1.0;
see [DATA_LICENSE.md](../DATA_LICENSE.md). Never treat estimates as measured data.

承認済み実測値のみを取得する公開・読み取り専用APIです。ユーザー登録や
APIキーなしでも利用できます。任意の無料キーで上限を引き上げられます。無料枠で運用し、容量・負荷に応じて利用を制限する場合があります。

| GET endpoint | Purpose |
| --- | --- |
| /health | Check that the public dataset is initialized |
| /dataset/version | Lightweight current dataset version (supports ETag/304) |
| /dataset/changes | Paginated initial snapshot or incremental changes |
| /parts | Paginated IDs with approved measurements |
| /parts/{part_id} | Approved measurements of one part (case-insensitive input) |
| /stats | Same global statistics policy as the website: counts only at 100 approved measurements |
 
Optional free keys: [Get a key without logging in](https://openbrickmass.pages.dev/developers).
Self-issued keys are valid for 90 days; issue and revoke on the same page.
See [hybrid API details](HYBRID_API.md) for anti-abuse and retention rules.
Keys are not required to fetch static or anonymous data.

Machine-readable contract: [OpenAPI 3.1](../public/openapi.json)
(hosted at `/openapi.json` once Pages is deployed).
Legacy full JSON/CSV exports remain available at `/api/export.json` and `/api/export.csv`.

All measurement responses contain only public approved measurement fields:
`id`, `part_id`, `color`, `variant`, `material`, `quantity`, `total_g`,
`resolution_g`, `weight_g` (grams per piece), `confidence`, `created_at`.
The ID is an opaque measurement key, **not a part ID**. Different colors, variants and
materials can have different masses. Scale resolution, quantity and confidence do
not guarantee independent verification. Never merge incompatible variants or interpret
confidence as a probability. Photos, private receipts, nicknames, notes, staff records,
IP/rate keys and contributor identifiers are not returned.
The pre-existing statistics threshold hides aggregate counters, not approved individual
measurements (which are already public and enumerable through JSON/CSV).

## Incremental startup sync for desktop applications

1. Store the last committed dataset version and a local dictionary of measurements keyed
   by measurement ID. No local version means no authoritative local dataset.
2. On application startup, asynchronously request `GET /dataset/version`.
   Optionally send `If-None-Match: "<saved-version>"`. If the server responds 304,
   or the returned version equals the saved version, no sync is necessary.
3. For a first sync, request `GET /dataset/changes?target=<version>&limit=200`.
   For a later sync, include `since=<last-committed-version>` as well.
4. Stage all returned changes in a temporary copy of the local dictionary:
   - `op: "upsert"`: replace or insert the measurement at `measurement.id`.
   - `op: "delete"`: remove the measurement at `id` if present.
   - `next_cursor`: if non-null, URL-encode it and send it in the next request,
     retaining the **same** `since` and `target`.
5. Only when `next_cursor` is null, and schema/version matches the requested target
   on every page, atomically commit the staged dictionary and version together.
   A DB transaction or temporary file plus atomic replace is recommended.
6. If the server returns 409 `dataset_changed`, discard all staged pages and retry
   from the last committed version. If 409 `reset_required`, use a fresh empty
   staging dictionary and full sync (omit since); do not discard the working cache
   until a new complete snapshot succeeds.
7. If offline, timeout, invalid response, unexpected schema, or 503: keep the old
   known-good cache, use an empty dictionary on first startup, and try next startup
   or after exponential backoff. Never advance the version after a partial sync.

Version strings are opaque, not part counts or timestamps. They can change after
approval, public-field edits, withdrawal, deletion or database reset — even if
the number of registered parts is unchanged. The server returns only the latest
state of each changed measurement (no historical withdrawn weights). An initial
sync may also include harmless deletion tombstones; remove-if-present is idempotent.
The target is a consistency check, not downloadable historical snapshots.
If all data is unchanged, just one small version request is needed. Each changes
page has at most 200 operations (default 100). Keep cursors opaque. URL-encode all
query values using your HTTP client.

### Example
The following IDs/versions/weights are illustrative only and are not published measurements.

```json
{
  "schema_version": 1,
  "license": "CC0-1.0",
  "since": null,
  "version": "0123456789abcdef0123456789abcdef:1",
  "changes": [
    {
      "op": "upsert",
      "measurement": {
        "id": "example-id",
        "part_id": "3001",
        "color": "Red",
        "variant": "",
        "material": "",
        "quantity": 2,
        "total_g": 4,
        "resolution_g": 0.01,
        "weight_g": 2,
        "confidence": 1,
        "created_at": "2026-01-01 00:00:00"
      }
    }
  ],
  "next_cursor": null
}
```

### Physics integration
At load or simulation initialization, select suitable approved measurements
for the model's part, variant and material (prefer matching color). Keep
measurement sources separate from geometry-based estimates. If none qualifies,
use the application's independent volume/density calculation. If a part has
no sound geometric estimate, keep it explicitly unresolved rather than
silently fabricating a mass. Snapshot the chosen masses and version for the
simulation session; do not change physics halfway through a run. The API
provides mass observations, not accurate centers of mass or inertia tensors.

### Requests
```sh
curl https://openbrickmass.pages.dev/api/v1/dataset/version
curl https://openbrickmass.pages.dev/api/v1/parts/3001
curl 'https://openbrickmass.pages.dev/api/v1/parts?limit=100'
```

For part list and lookup, send the returned `next_cursor` as `after`.
Those exploratory endpoints are not guaranteed to represent one immutable
snapshot across requests; use the dataset synchronization endpoint for that.

The API is public and CORS-enabled for GET requests; no credentials required. Optional free keys use the X-OBM-API-Key header.
Write methods are rejected. Network errors, 429 or 503 should be retried with
exponential backoff, not an immediate polling loop. Native rate limits are approximate per Cloudflare location, not a guaranteed global quota. See [Hybrid API & static distribution](HYBRID_API.md).
