-- Review #2 (Update 22).

-- Atomic moderator decisions: the claim writes a random token; every other statement in the same
-- batch only acts while the case carries that token, so a lost race or a failed step changes nothing.
ALTER TABLE cases ADD COLUMN decision_token TEXT;

-- Severity: one report for sexual / contact (luring) / threat puts the case in the urgent queue.
ALTER TABLE cases ADD COLUMN urgent INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS cases_urgent ON cases(status, urgent, opened_at);

-- Server-side Firebase deletion with retries. The uid is kept only until Firebase confirms the
-- deletion; the tombstone (deleted_accounts) is kept at least as long.
CREATE TABLE IF NOT EXISTS firebase_deletions (
  uid TEXT PRIMARY KEY,
  uid_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_try INTEGER NOT NULL,
  last_error TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS firebase_deletions_due ON firebase_deletions(next_try);
