-- Hisn community, reports and moderation (spec: claude/hisn-community-moderation-spec.md)
-- Times are unix milliseconds.

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL UNIQUE,            -- Firebase uid; never shown to moderators
  gender TEXT CHECK (gender IN ('m','f')),
  verified INTEGER NOT NULL DEFAULT 0, -- Google sign-in or email confirmed with the code
  name TEXT,                           -- chosen nickname (also in names)
  temp_name TEXT,                      -- set by the server while a name is hidden / must be changed
  must_rename INTEGER NOT NULL DEFAULT 0,
  warnings INTEGER NOT NULL DEFAULT 0, -- active warnings since the last ban (moderators only give them)
  ban_count INTEGER NOT NULL DEFAULT 0, -- how many chat bans so far (each one is longer)
  banned_until INTEGER,                -- can't send chat messages until then (NULL = not banned)
  upheld INTEGER NOT NULL DEFAULT 0,   -- reports by this user that moderators upheld
  decided INTEGER NOT NULL DEFAULT 0,  -- reports by this user that moderators decided
  created_at INTEGER NOT NULL
);

-- Unique display names (normalized key). One row per user.
CREATE TABLE IF NOT EXISTS names (
  key TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  display TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Names removed by a moderator cannot be claimed again (by anyone) for a year.
CREATE TABLE IF NOT EXISTS blocked_names (
  key TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);

-- Only groups (forts up to 30, private groups). There is no global room (decision Update 19).
-- Each group gets a random id and a join code.
CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('fort','private')),
  gender TEXT NOT NULL CHECK (gender IN ('m','f')),
  name TEXT,
  icon TEXT,
  color TEXT,
  code TEXT UNIQUE,
  cap INTEGER NOT NULL DEFAULT 30,
  created_at INTEGER NOT NULL
);

-- One group per user at a time (enforced in code: user_id is UNIQUE here).
CREATE TABLE IF NOT EXISTS room_members (
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (room_id, user_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'visible' CHECK (state IN ('visible','pending','removed')),
  client_id TEXT,                      -- sent by the app; a retried send with the same id is stored once
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS messages_client ON messages(user_id, client_id) WHERE client_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS messages_room ON messages(room_id, id);
CREATE INDEX IF NOT EXISTS messages_user ON messages(user_id, created_at);

-- A case groups all reports on one target (a message, or a user's name).
CREATE TABLE IF NOT EXISTS cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_type TEXT NOT NULL CHECK (target_type IN ('message','name')),
  target_id INTEGER NOT NULL,          -- messages.id or users.id
  subject_user_id INTEGER,             -- author / name owner (NULL after account deletion)
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','decided')),
  weight REAL NOT NULL DEFAULT 0,
  reporters INTEGER NOT NULL DEFAULT 0,
  devices INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  signals TEXT,                        -- JSON list of suspicious-pattern flags for the moderator
  snapshot TEXT,                       -- JSON: reported text + short context (deleted with the case)
  decision TEXT,
  decided_by TEXT,                     -- moderator email
  opened_at INTEGER NOT NULL,
  decided_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS cases_open_target ON cases(target_type, target_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS cases_status ON cases(status, decided_at);

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  reporter_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  device TEXT,
  reason TEXT NOT NULL,
  weight REAL NOT NULL,
  reporter_created_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (reporter_id, target_type, target_id)
);

CREATE TABLE IF NOT EXISTS warnings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  case_id INTEGER,
  reason TEXT NOT NULL,                -- category shown to the user
  note TEXT,                           -- internal, moderators only
  by_email TEXT NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

-- Chat ban = can read, can't send (community + groups). 1st: 7 days, then 14, 30, 90.
CREATE TABLE IF NOT EXISTS bans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL,              -- 1 = first ban
  until INTEGER NOT NULL,
  auto INTEGER NOT NULL DEFAULT 0,     -- 1 = applied by the 2nd warning
  by_email TEXT NOT NULL,
  note TEXT,
  lifted_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS bans_user ON bans(user_id, created_at);

CREATE TABLE IF NOT EXISTS appeals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('warning','ban','name')),
  ref_id INTEGER NOT NULL,             -- warnings.id, bans.id, users.id (name)
  text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','rejected')),
  decided_by TEXT,
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  UNIQUE (user_id, kind, ref_id)
);

CREATE TABLE IF NOT EXISTS roles (
  email TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('admin','moderator')),
  added_by TEXT,
  created_at INTEGER NOT NULL
);

-- "This person needs help": never a penalty. The author sees a gentle support card once.
CREATE TABLE IF NOT EXISTS help_flags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  shown INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, day)
);

-- Who did what. No message text here.
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL,                 -- moderator email, or 'system'
  action TEXT NOT NULL,
  target_type TEXT,
  target_id INTEGER,
  case_id INTEGER,
  note TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_time ON audit_log(created_at);

-- Encouragement wall: ready-made messages only (no free text, no sender stored).
-- "I need encouragement" lasts 6 hours.
CREATE TABLE IF NOT EXISTS cheer_needs (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  gender TEXT NOT NULL,
  received INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS cheer_needs_pick ON cheer_needs(gender, created_at);

CREATE TABLE IF NOT EXISTS cheers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  to_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  preset TEXT NOT NULL,
  seen INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS cheers_inbox ON cheers(to_user, seen);

-- "N people had a clean day today": one row per user per day, only if the user left the counter on.
-- Kept 2 days, used only for the count.
CREATE TABLE IF NOT EXISTS clean_days (
  day TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (day, user_id)
);

-- Rate-limit counters (moved from KV: KV's free tier allows only 1,000 writes a day).
CREATE TABLE IF NOT EXISTS rate_counters (
  key TEXT PRIMARY KEY,
  n INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

-- Deleted accounts: SHA-256 of the Firebase uid only, so an old token can't silently re-create the account.
-- The app also deletes the Firebase user. Kept 30 days (tokens live 1 hour).
CREATE TABLE IF NOT EXISTS deleted_accounts (
  uid_hash TEXT PRIMARY KEY,
  deleted_at INTEGER NOT NULL
);

-- "Block this member" (for me only): their messages disappear from my view. They are not told.
CREATE TABLE IF NOT EXISTS user_blocks (
  blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);
