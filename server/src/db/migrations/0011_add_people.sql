-- A sign-in for each person (issues #120 and #131): who a session, a Face ID key and a
-- phone's notifications belong to. Everyone shares the same money, so no other table changes.

-- The people who may use the app. The owner runs the server and signs in with APP_PASSCODE,
-- so has no passcode here; everyone else is a member, with a passcode of their own.
CREATE TABLE people (
  -- AUTOINCREMENT: a removed person's id is never given to the next one.
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
  passcode_hash TEXT,             -- a member's passcode, hashed; NULL for the owner
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK ((role = 'owner') = (passcode_hash IS NULL))
);
CREATE UNIQUE INDEX idx_people_one_owner ON people(role) WHERE role = 'owner';
INSERT INTO people (name, role) VALUES ('Owner', 'owner');

-- person_id on the three tables that say who may get in or be told things. Every row so far is
-- the owner's. The tables are rebuilt because a new required column would need a DEFAULT, and
-- then code that forgot to say whose row it is would quietly make it the owner's.
CREATE TABLE passkeys_new (
  id TEXT PRIMARY KEY,            -- credential ID, base64url
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  public_key TEXT NOT NULL,       -- COSE public key, base64url
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT,                -- JSON array
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at TEXT
);
INSERT INTO passkeys_new (id, person_id, public_key, counter, transports, name, created_at, last_used_at)
  SELECT id, (SELECT id FROM people WHERE role = 'owner'), public_key, counter, transports, name, created_at, last_used_at
  FROM passkeys;
DROP TABLE passkeys;
ALTER TABLE passkeys_new RENAME TO passkeys;

CREATE TABLE sessions_new (
  token_hash TEXT PRIMARY KEY,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  passkey_id TEXT REFERENCES passkeys(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  lasting INTEGER NOT NULL DEFAULT 0,
  passcode_mark TEXT
);
INSERT INTO sessions_new (token_hash, person_id, passkey_id, created_at, last_used_at, lasting, passcode_mark)
  SELECT token_hash, (SELECT id FROM people WHERE role = 'owner'), passkey_id, created_at, last_used_at, lasting, passcode_mark
  FROM sessions;
DROP TABLE sessions;
ALTER TABLE sessions_new RENAME TO sessions;

CREATE TABLE push_subscriptions_new (
  endpoint TEXT PRIMARY KEY,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  subscription TEXT NOT NULL,     -- JSON from PushManager.subscribe()
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO push_subscriptions_new (endpoint, person_id, subscription, created_at)
  SELECT endpoint, (SELECT id FROM people WHERE role = 'owner'), subscription, created_at FROM push_subscriptions;
DROP TABLE push_subscriptions;
ALTER TABLE push_subscriptions_new RENAME TO push_subscriptions;
