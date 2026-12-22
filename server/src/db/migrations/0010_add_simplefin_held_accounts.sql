-- A bank linked again at SimpleFIN can send its accounts under new ids (issue #130). An account that
-- looks like one that stopped coming waits here until the owner says whether it is the same one.
CREATE TABLE simplefin_held_accounts (
  held_id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES items(item_id) ON DELETE CASCADE,
  conn_id TEXT NOT NULL,                      -- SimpleFIN's ids for it
  remote_id TEXT NOT NULL,
  name TEXT NOT NULL,
  institution_name TEXT NOT NULL,
  balance REAL NOT NULL,                      -- as SimpleFIN sends it: what you owe is negative
  -- NULL: waiting. 'new': another account, added by the next sync. 'replaced': the first ids of
  -- replaced_by, which has new ones now. Left out while that account comes, so it isn't counted
  -- twice; waits while it doesn't, with replaced_by kept for when it comes again.
  answer TEXT CHECK (answer IN ('new', 'replaced')),
  replaced_by TEXT REFERENCES accounts(account_id) ON DELETE CASCADE,
  CHECK (answer IS NOT 'replaced' OR replaced_by IS NOT NULL)
);

-- The posted transactions an account had when it came back under new ids. SimpleFIN can send them
-- again under new ids too: new_id is that one, once it has come, so it is never added as another.
CREATE TABLE simplefin_moved_transactions (
  transaction_id TEXT PRIMARY KEY REFERENCES transactions(transaction_id) ON DELETE CASCADE,
  new_id TEXT UNIQUE,
  -- 1: only the day and amount matched, not the description.
  by_day_only INTEGER NOT NULL DEFAULT 0
);

-- 0: the last answer left this account out, whatever the reason.
ALTER TABLE simplefin_accounts ADD COLUMN in_last_answer INTEGER NOT NULL DEFAULT 1;
