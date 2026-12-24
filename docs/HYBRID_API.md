# Hybrid API and static distribution / ハイブリッド配信

## Public dynamic API
All v1 GET endpoints are available without accounts or API keys. Optional free
keys are sent only via the `X-OBM-API-Key` header. Do not use query parameters
for secrets. Invalid/revoked supplied keys return 401 (no silent anonymous
fallback). Limits return 429 with Retry-After: 60. Missing production limiter
configuration returns 503. Existing public measurement/catalog/statistics/export
routes share protection to avoid bypassing the v1 rate limits.

| Limit | Default (each Cloudflare location, approximate) |
|---|---:|
| Anonymous source | 30 per minute |
| Valid key | 120 per minute |
| Any one network source, including keys | 180 per minute |
| Shared read API | 600 per minute |

These values are configured in wrangler.toml and can be tuned. The native
bindings use local cached counters, not D1 writes. Counts are eventually
consistent and not global; the system cannot guarantee a hard global 100k/day
request budget or protect other routes from all distributed traffic. Denied
requests still invoke Functions/Workers. No exact per-key usage accounting is
stored (avoids privacy and D1 write amplification). Monitor Cloudflare usage and
429/503 responses. Apply pre-Worker abuse controls if available on your existing
plan; do not upgrade automatically.

## Free key issuance and revocation

Initially administrator-issued, not public self-registration. No new public
accounts, email storage or identity tracking. Administrators may issue a key to
a developer who requests one, or to the static publisher. Use the existing
authorized staff mechanism (e.g. X-OBM-Staff-Token). Only owner/admin can manage
keys; ordinary contributor receipts and public keys cannot do so.

POST /api/admin/api-keys (JSON body):
- `{"action":"issue","label":"developer application"}`: returns 201 with
  id, label and api_key. Copy the credential securely ONCE; never commit it.
- `{"action":"revoke","id":"<issued-id>"}`: revokes immediately.
- GET /api/admin/api-keys: paginated metadata, including revoked_at, no token
  or stored hash. Pass next_cursor as after.

Keys are random 256-bit tokens; only SHA-256 digests are persisted. Use non-PII
application labels. Maximum 1,000 active keys. No per-request D1 writes. A keyed
read performs one indexed key lookup; anonymous reads don't look up keys.

## Static distribution for client applications

The production origin is `https://openbrickmass-data.pages.dev`. This **separate Pages project has no
Functions or Workers**, so client static downloads do not invoke the existing
site's catch-all middleware, the API Worker, or D1. No R2/KV or paid resources.
Do not embed the publisher's key in any distributed client.

- GET /manifest.json: version, license, full chunk descriptors and optional
  delta from immediately previous published version.
- Each descriptor includes file (SHA-256-addressed filename), sha256 and bytes.
- Gzip files contain JSON with schema_version, license, version and
  measurements (full), or since and changes (delta).
- Chunks have at most 2,000 records; gzip and raw chunk sizes capped at 8 MiB.
  Publisher safety cap: 200,000 rows/changes. No fake data, photos, nicknames,
  private notes, tokens, IPs or staff fields. No aggregate statistics fields.
- Manifest and files cache for 300 seconds. Data is published only from the
  approved dynamic API; the manifest version is the published snapshot version,
  which may lag the live API by up to the publishing interval plus delays.
- Default scheduled update checks every six hours; skip deployment if unchanged.
  Manual workflow_dispatch for urgent correction. Only latest snapshot and
  one delta are staged. Older clients use full snapshot. Prior published CC0
  copies, caches and historic Pages deployment URLs cannot be retroactively
  revoked; remove obsolete deployments if needed.

### Client algorithm
1. Check static manifest in background on startup (or at most once per day).
2. If unchanged, keep local DB. If version matches delta.since, download delta
   chunks; otherwise download full chunks. Verify SHA-256 and schema/version,
   validate and decompress with a bounded output size, apply to staged cache.
   All filenames must be content-addressed and fetched from the fixed static
   origin. If files disappear during deployment or hash fails, retry later.
3. Commit cache + version atomically only after every chunk succeeds.
4. On failure retain old cache; fall back to dynamic API (anonymous, backoff)
   if necessary, and volume/density estimation for missing valid measurements.
5. Freeze version/mass during simulation. Never represent estimates as measured.

### Production setup (operator approval required)
1. Confirm Cloudflare account remains Workers/Pages Free. Confirm four namespace
   IDs in wrangler.toml are unused, adjust if needed. Apply D1 migrations 0004,
   0005 after backup, deploy existing Worker and Pages, smoke test dynamic routes.
2. Create an independent static-only Cloudflare Pages project named
   openbrickmass-data (verify name availability). Do not connect Functions or
   deploy PRs there. Ensure it serves the intended public hostname.
3. Issue a dedicated free API key. Configure GitHub Actions secrets
   OBM_PUBLISHER_API_KEY, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_PAGES_API_TOKEN
   (least privilege Pages deploy token). Never expose these values publicly.
4. After merging, set repository variable OBM_STATIC_PUBLISH_ENABLED=true.
   Run Publish static dataset workflow on main with bootstrap=true for first
   publish (set create_project=true only if the dedicated project does not yet exist). Subsequent scheduled jobs use live version check and delta.
   If publication fails, repair then retry; previous deployment stays served.
5. Verify anonymous access and gzip integrity, confirm static requests do not
   invoke Workers/Pages Functions. Monitor quotas and job/deployment history.
   Maximum routine schedule 4 attempts/day (~124/month), no deploy when
   unchanged; manual runs and other account builds also consume limits.
   Disable the variable if quota is constrained. Do not enable billing.

Official references:
- https://developers.cloudflare.com/pages/functions/pricing/
- https://developers.cloudflare.com/pages/platform/limits/
- https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/

### Test scope
Isolated SQLite, fake rate-limit bindings, and mocked publication HTTP only.
No synthetic submissions or load requests are sent to production. Synthetic
5,000-request limiter replay and 10,000-measurement gzip publication exercise
the application logic; they do not measure real Cloudflare CPU, latency,
D1 reads, or native approximate-limit accuracy. Production deployment and
free-plan entitlement must be verified before activation.
