# Deployment and alpha launch checklist

- Cloudflare Pages: openbrickmass.pages.dev; build root pages, command npm run build, output dist. The Pages service binding OBM_API connects to the private Worker.
- Worker: openbrickmass-api. Disable workers.dev and public Worker previews. Keep the D1 binding and production PUBLIC_ORIGIN.
- D1: obm; apply migrations once to an empty database. Never reapply an already-applied migration.
- Private preview: configure OBM_PREVIEW_PASSWORD as an encrypted Pages secret (24+ random characters), HTTP Basic username obm. Only set OBM_PUBLIC=1 for an explicitly approved public release. Keep preview deployments private.
- Worker runtime: RATE_SECRET, TURNSTILE_SECRET, OWNER_ADMIN_TOKEN (encrypted), TURNSTILE_SITE_KEY; never enable LOCAL_DEV or LOCAL_ADMIN_TOKEN in production.
- Owner key: at least ten random characters, longer preferred. Individual staff tokens are random 256-bit secrets and stored as hashes; five failed attempts per ten-minute network-source window. Never publish credentials.
- Photo storage: dedicated confirmed Supabase Auth machine account; a private obm-evidence bucket (JPEG only, 2 MB storage limit; Worker 1.5 MB). Apply the scoped RLS policy template in supabase/obm_storage_machine_scope.sql using your own machine account. Worker runtime variables SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_STORAGE_EMAIL, SUPABASE_STORAGE_UID, encrypted SUPABASE_STORAGE_PASSWORD. No project-wide service-role credential.
- Free tier only; no payment card, paid upgrade, or automatic overage. Monitor shared storage, D1 and request limits. Stop submissions when capacity is tight.
- Run npm test and npm run build; do not seed production with synthetic measurements. Test photo storage from the owner administration page while submissions are paused. Disposable JPEG probe does not create a measurement.
- Before opening submissions, verify anonymous API access controls, D1, Turnstile, moderation, exports, and photo privacy. Never import Studio/BrickLink weight data. No catalog is shipped.
- Known alpha limitations: genuine live measurement submission remains untested until a contributor supplies a real measurement. Anonymous identities cannot be conclusively linked to staff; self-review is prohibited operationally but not automatically enforced. Confidence levels are L1/L2, not independent verification. Periodically review rejected/orphan objects and rate-limit history; automated retention cleanup is not implemented.
- Obtain explicit approval before opening site or repository to the public.

## 2026-12-19 release-candidate checks
Nine isolated tests pass and production build passes. Live owner authentication succeeded. Live storage probe upload/read, private access enforcement, and removal verified; deletion is checked against authenticated object metadata rather than potentially cached bytes. Initial production data is empty; no fake weights registered. End-to-end genuine measurement submission is deferred until measuring equipment is available.

## Review remediation
- Pages project uses the canonical `pages/functions/` directory; the redundant root-level Pages function and config have been removed. The SPA uses Pages' default history fallback; the invalid catch-all redirect rule was removed.
- Security headers are applied by the Pages middleware for HTML served through Functions and mirrored in public/_headers for static assets. CSP permits only same-origin scripts and the Cloudflare Turnstile and Web Analytics script/connection/frame hosts. Inline styles are allowed for widget compatibility, but inline scripts and eval are not.
- Admin queue uses 25-record server-side pages; status filters, separately paged reports and page-scoped proposals. Offset pagination is bounded, with deterministic ordering; for very large datasets monitor D1 read quotas and consider indexed cursor pagination.
- Owner token remains unchanged. A longer random owner token (32 bytes recommended) is an optional owner-controlled rotation, not a migration requirement.
- UI smoke: install Python Playwright and a Chromium browser, then run `python tests/ui_smoke.py` (or set `OBM_CHROMIUM` to an installed Chromium executable). All data in tests is isolated.


## Public API v1 rollout
- Keep the public Pages service binding and private Worker unchanged; no separate publicly accessible Worker URL or paid service is needed.
- Run `npm test` and `npm run build`; validate migration 0004 against an isolated D1/SQLite database with existing approved data.
- Inspect pending D1 migrations and create/confirm a recoverable backup before production schema changes:
  `npx wrangler d1 migrations list obm --remote`.
- With production approval, apply pending migration 0004 using
  `npx wrangler d1 migrations apply obm --remote`. It creates only revision tracking tables, indexes and triggers, seeding from already approved data. No fake measurements, destructive schema changes or credentials.
- Deploy the Worker with its existing production variables/secrets intact: `npx wrangler deploy`.
- Deploy Pages via its normal build to publish `/openapi.json`. No new binding is needed.
- Smoke-test read-only endpoints from the actual Pages origin: `/api/v1/health`, `/api/v1/dataset/version` (including ETag/304), `/api/v1/dataset/changes`, `/api/v1/parts`, and `/api/v1/stats`. Confirm legacy endpoints still respond. Do not insert fictitious measurements into production.
- Monitor Worker requests and D1 rows read/written; add deployment-level abuse protection before broad promotion. Clients must back off and sync only when needed. Tombstones are intentionally retained to support clients returning after long offline periods; if compacted, rotate the epoch and require a full resync.
- After restoring an older database backup, rotate the epoch before reopening the API: `UPDATE public_dataset_state SET epoch=lower(hex(randomblob(16))) WHERE singleton=1;` (a deliberate operator action). Clients then full-resync rather than mistaking reused revision numbers for current data.
- In case of rollback, redeploy the previous Worker; the additive migration can remain in place and track approved changes without exposing new endpoint responses.

## Hybrid API and static distribution
Migration 0005 adds hashed public API keys. Deploy 0004 and 0005 before updating
the Worker, including the four native rate-limit bindings. See
[HYBRID_API.md](HYBRID_API.md) for provisioning the separate static-only Pages
project, opt-in publication workflow, free-plan constraints, and rollback.
The static workflow is disabled until explicitly enabled by the operator.
