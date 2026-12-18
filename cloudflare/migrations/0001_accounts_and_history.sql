-- Accounts, sessions and suggestion history for smartsnack.nikshith.cv (Cloudflare D1, SQLite).
-- Applied with: npx wrangler@4 d1 migrations apply smartsnack --remote   (see cloudflare/README.md)

CREATE TABLE users (
  id         TEXT PRIMARY KEY,                    -- random UUID
  email      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name       TEXT NOT NULL,
  pw_salt    TEXT NOT NULL,                       -- base64, 16 random bytes per user
  pw_hash    TEXT NOT NULL,                       -- base64 PBKDF2-SHA256 output, 32 bytes
  pw_iter    INTEGER NOT NULL,                    -- iterations used, so they can be raised later
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- The cookie holds a random token; only its SHA-256 is stored, so a leaked table can't be replayed as sessions.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL                     -- unix seconds
);
CREATE INDEX sessions_by_user ON sessions(user_id);

-- One row per set of suggestions shown to a signed-in person (what /history lists).
CREATE TABLE history (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  source     TEXT NOT NULL CHECK (source IN ('Home', 'Ideas', 'Journal', 'Scan', 'Pantry')),
  label      TEXT NOT NULL,
  payload    TEXT NOT NULL CHECK (length(payload) <= 16384)  -- JSON: items as shown (with grades), rules, mood
);
CREATE INDEX history_by_user ON history(user_id, id DESC);

-- Fixed-window counters for log in / sign up attempts (per hashed visitor address and per email).
CREATE TABLE auth_attempts (
  key          TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL
);
