-- SimpleFIN as a second way to link banks (issue #130). Adds two columns and two empty tables;
-- every connection already there keeps working as Plaid's.

-- Which service a connection goes through: 'plaid' or 'simplefin'. It means nothing for the
-- connection that holds the accounts you enter yourself (kind 'manual').
ALTER TABLE items ADD COLUMN provider TEXT NOT NULL DEFAULT 'plaid' CHECK (provider IN ('plaid', 'simplefin'));

-- The bank an account is at, when its connection covers several (SimpleFIN). NULL: the
-- connection's own institution_name.
ALTER TABLE accounts ADD COLUMN institution_name TEXT;

-- SimpleFIN allows about 24 requests a day and turns access off well past that, so what was
-- asked is counted here. One row per SimpleFIN connection; only the current day is kept.
CREATE TABLE simplefin_links (
  item_id TEXT PRIMARY KEY REFERENCES items(item_id) ON DELETE CASCADE,
  last_tried_at TEXT,                         -- UTC, written before the first request of a sync
  requests_on TEXT,                           -- the UTC day requests_made counts
  requests_made INTEGER NOT NULL DEFAULT 0,
  paused_on TEXT                              -- the UTC day SimpleFIN warned about too many requests
);

-- How far each SimpleFIN account is synced. Its balance and type are in accounts.
CREATE TABLE simplefin_accounts (
  account_id TEXT PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
  conn_id TEXT NOT NULL,                      -- SimpleFIN's ids: an account's is unique only within
  remote_id TEXT NOT NULL,                    -- its connection (one sign-in at one bank)
  added_on TEXT NOT NULL DEFAULT (date('now')), -- the day it was first seen: it counts as in use since then
  synced_through TEXT,                        -- the last day its transactions came in without an error
  history_before TEXT,                        -- older transactions are still to be fetched from before this day; NULL = done
  last_error TEXT,                            -- what SimpleFIN last said was wrong with it
  missing_since TEXT,                         -- the day SimpleFIN stopped sending it
  UNIQUE (conn_id, remote_id)
);

-- A bank can list a pending charge and its posted one side by side for a few days. The pair is kept
-- from the day the posted one comes in, so what you set on the pending one goes to the right charge.
CREATE TABLE simplefin_pending_pairs (
  pending_id TEXT PRIMARY KEY REFERENCES transactions(transaction_id) ON DELETE CASCADE,
  posted_id TEXT NOT NULL UNIQUE REFERENCES transactions(transaction_id) ON DELETE CASCADE
);
