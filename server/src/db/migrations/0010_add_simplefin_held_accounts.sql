-- A bank linked again at SimpleFIN can send its accounts under new ids (issue #130). An account that
-- looks like one that stopped coming waits here until the owner says whether it is the same one.
-- The list is made again by each sync; only is_new is an answer.
CREATE TABLE simplefin_held_accounts (
  held_id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES items(item_id) ON DELETE CASCADE,
  conn_id TEXT NOT NULL,                      -- SimpleFIN's new ids for it
  remote_id TEXT NOT NULL,
  name TEXT NOT NULL,
  institution_name TEXT NOT NULL,
  balance REAL NOT NULL,                      -- as SimpleFIN sends it: what you owe is negative
  is_new INTEGER NOT NULL DEFAULT 0           -- 1: the owner said it is another account; the next sync adds it
);

-- The day the owner said it came back under new ids. Its transactions up to then can come again
-- under new ids too, and those already here are skipped.
ALTER TABLE simplefin_accounts ADD COLUMN rejoined_on TEXT;
