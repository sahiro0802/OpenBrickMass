ALTER TABLE public_api_keys ADD COLUMN issued_via TEXT NOT NULL DEFAULT 'admin' CHECK(issued_via IN ('admin','self'));
ALTER TABLE public_api_keys ADD COLUMN expires_at TEXT;
CREATE INDEX public_api_keys_capacity ON public_api_keys(issued_via,revoked_at,expires_at);

-- Successful self-service issues only. Daily keyed source hashes and
-- one-way challenge digests are deleted after two UTC calendar days.
CREATE TABLE public_api_key_issuance (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  source_hash TEXT NOT NULL,
  challenge_hash TEXT NOT NULL UNIQUE
);
CREATE INDEX public_api_key_issuance_day_source ON public_api_key_issuance(day,source_hash);
