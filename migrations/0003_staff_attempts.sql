CREATE TABLE IF NOT EXISTS staff_attempts (
  source_hash TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  failures INTEGER NOT NULL
);
