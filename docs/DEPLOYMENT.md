# Non-public launch checklist / 公開前チェックリスト
As of 2026-12-19. Planned names; not registered or reserved.

- Pages: openbrickmass.pages.dev (availability unconfirmed).
- Worker: openbrickmass-api. No workers.dev and no public preview URLs.
- D1: obm.
- GitHub: sahiro0802/OpenBrickMass, PRIVATE initially; public search returned no exact-name repository, not trademark clearance.
- Supabase: existing FTD (free-to-download), dedicated private bucket obm-evidence, 1.5 MB JPEG only, no general public bucket access; do not change FTD's app or auth policies. Existing bucket policies inspection is blocked by connection timeout, so bucket NOT created.
- Free plan only. Stop if paid plan, card or identity verification is required. No automatic upgrades, no R2. Shared storage and egress quotas apply to FTD.
- Never add any credentials to GitHub, public JavaScript, or this ZIP. Avoid FTD-wide service-role key for OBM; prefer a least-privilege storage gateway with dedicated server credential scoped to bucket, or isolated project. The current worker supports Supabase server credential, but broad credential use is a security release gate; a compromised shared key could access other FTD data. User must separately approve that risk or implement bucket-scoped credentials.
- Required: review anonymous upload privacy; set operational cleanup for rejected/orphan photos, old rate hashes and receipts; test moderation and back up D1. Anonymous user identity cannot be proven, so cannot strictly block staff self-approval. L3/L4 independent-measurement verification not implemented; current confidence levels are L1/L2 only and photo evidence is not proof of truth.
- Real part catalog import requires verified source, identifiers, and license. Do not use Studio-derived data. No catalog rows shipped.
- Non-public preview: configure Cloudflare Access for entire site BEFORE first deployment, include preview deployments, require staff sign-in. Test anonymous direct URL denial. Access admin routes and Worker JWT must remain protected when site is opened to public.
- Create D1 on free plan with `npx wrangler d1 create obm`; replace placeholder DB ID in wrangler.toml; run `npx wrangler d1 migrations apply obm --remote`.
- Configure Turnstile site key and secret for exact Pages hostname. Set Worker secrets with wrangler secret put (RATE_SECRET, TURNSTILE_SECRET, SUPABASE_URL, SUPABASE_SERVICE_KEY, ACCESS_TEAM_DOMAIN, ACCESS_AUD, OWNER_EMAIL), set TURNSTILE_SITE_KEY as nonsecret variable. No LOCAL_DEV and no LOCAL_ADMIN_TOKEN. PUBLIC_ORIGIN exact site address. Configure Access admin routes before public release.
- Worker deployment: `npx wrangler deploy`; Pages binding OBM_API refers to Worker name. Create Pages project, use GitHub private repo or direct deployment with root build output dist and Functions API proxy. Rename wrangler.pages.toml to wrangler.toml in an isolated Pages deployment directory (copy functions/ and dist/) to avoid Worker config collision. Confirm service binding in dashboard. 
- Test live D1 persistence, photos upload and read, role JWT, Turnstile, rate limits, CSV/JSON, desktop/mobile Japanese/English. Use test-only environment, empty all test data before release. Never seed fictional measurements in production.
- Ask owner explicitly for general-public launch approval, then switch Pages public only, preserve admin Access and private storage, optionally make repo public after separate confirmation.

Official reference:
https://developers.cloudflare.com/pages/platform/limits/
https://developers.cloudflare.com/d1/platform/limits/
https://developers.cloudflare.com/pages/functions/bindings/
https://developers.cloudflare.com/cloudflare-one/access-controls/applications/
https://supabase.com/pricing
https://supabase.com/docs/guides/storage/buckets/fundamentals
https://creativecommons.org/publicdomain/zero/1.0/
https://opensource.org/license/mit

## Dashboard preflight (2026-12-19)
D1 obm database provisioned, ID 26e815d8-a948-44be-a145-82e91ed86881. Initial SQL was applied **manually via console**, verified tables and trigger, so do not reapply 0001 to this database. Submissions are disabled (settings.submissions_open=0); measurements=0. FTD private storage bucket obm-evidence created, JPEG only, 2 MB bucket limit (worker uses lower limit), zero bucket policies.
Pages Git integration: root directory pages, build command npm run build, output directory dist; root app uses Node 24. The Pages middleware denies all requests (503) unless a high-entropy preview password (secret OBM_PREVIEW_PASSWORD, at least 24 characters, username obm) is configured. Never set OBM_PUBLIC=1 until approval. Verify denial anonymously after deployment; protect admin with Cloudflare Access separately. Configure preview and production environments separately. No broad FTD service role key until risk resolved.

## Card-free administrator authentication
Cloudflare Zero Trust Free checkout requested a card and possible overage billing; not activated. Instead, the worker supports OWNER_ADMIN_TOKEN (encrypted secret, at least 10 random characters; longer keys recommended) and individual cryptographically random 256-bit staff keys. Staff keys are shown once, stored only as SHA-256 hashes, can be reissued/revoked, and inherit D1 staff roles. The UI holds keys in component memory only, separate from the preview HTTP Basic authentication. Apply 0002_staff_credentials.sql and 0003_staff_attempts.sql to D1 before configuring the owner secret. Do not use a reused or predictable password. A hashed network-source counter allows five failed authentication attempts per ten-minute window; successful authentication clears it. Existing optional Access JWT verification remains supported. Do not activate paid services. Photo storage uses a dedicated confirmed Supabase Auth machine account with bucket-scoped RLS. Configure SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_STORAGE_EMAIL, SUPABASE_STORAGE_UID and encrypted SUPABASE_STORAGE_PASSWORD in Worker runtime settings only. Never use a project-wide service key. The owner can run a disposable JPEG round-trip while submissions are paused; no measurement is created. A short-lived user JWT is cached per Worker isolate.
