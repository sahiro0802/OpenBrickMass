# OpenBrickMass (OBM)
An independent, community-driven database of measured construction-brick masses. Not affiliated with LEGO Group.
実物のブロック部品の重量を集める独立したオープンデータプロジェクトです。

**Status: public alpha.** The hosted site is at https://openbrickmass.pages.dev/. The initial dataset is intentionally empty. No Studio-derived data. Automated tests use isolated in-memory SQLite fixtures; those fixtures are never published.

## Features
- No public accounts. Public submissions require original-measurement and CC0 consent.
- English/Japanese UI; measurements grouped by part ID, color and variant.
- Optional evidence; for unknown part IDs, a part photo and consent are required. Photos await staff clearance before community identification.
- Private submission receipt; nickname opt-in and NFKC/case/space deduplication. Credit withdrawal via private receipt. Same nicknames may belong to different people; not verified identities.
- 50 unresolved parts maximum by default, enforced by database trigger. Staff can change the cap and pause submissions.
- Counts and contributor display unlock at 100 approved submissions. No rankings or payment.
- D1 moderation, reports, audit events, roles (owner, admin, moderator, verifier). Dedicated revocable staff keys authenticate staff; anonymous contributor identities cannot be conclusively linked to staff.
- JSON/CSV CC0 export of approved measurement fields only.
- Server-side moderation paging, status filters and confirmation for irreversible actions.

## Public API v1

Read-only approved measurements (anonymous or optional free keys), including versioned incremental sync for offline clients. See [API guide](docs/PUBLIC_API.md) and [OpenAPI 3.1](public/openapi.json). Deployment requires migrations 0004 and 0005 before the Worker is updated. See [hybrid distribution and API keys](docs/HYBRID_API.md).

## Local development
Node.js 24+, npm. Use two terminals:
    
    npm ci
    npm test
    npm run build
    npm run db:local
    cp .dev.vars.example .dev.vars
    npm run worker:dev
    npm run dev

Open http://localhost:5173. Local worker accepts a test-only admin token and skips CAPTCHA only for localhost. Local photo storage is not connected by default; photo roundtrip needs the controlled cloud test. Never use local token or LOCAL_DEV in production. Empty catalog initially: part IDs can be entered manually; verified catalog import is a separate release gate. No part weight import.

## Production
See [deployment checklist](docs/DEPLOYMENT.md). Do not create public preview URLs or publish repository without the owner's explicit approval. Code MIT, approved measurement data CC0 (see DATA_LICENSE.md).

## Tests
Twelve automated API/security tests, isolated browser UI smoke and production build pass. Live administrator authentication and private photo storage upload, download, anonymous-access denial, and cleanup were verified. Live submission of a genuine measured part remains to be verified. See [deployment checklist](docs/DEPLOYMENT.md).
