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
