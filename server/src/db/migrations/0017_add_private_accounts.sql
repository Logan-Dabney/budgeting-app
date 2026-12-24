-- Private accounts (issue #131). One is seen only by who added it, and counts for nobody: everything both
-- people see reads the shared_ views (db/schema.ts), never the tables. test/db/private-data.test.ts checks every query.

-- The first day it is private; NULL: everyone sees it. Its transactions from before that day stay shared, so past
-- months don't change. '0001-01-01': private since it came into the app. Never without who added it, or nobody could see it.
ALTER TABLE accounts ADD COLUMN private_from TEXT
  CHECK (private_from IS NULL OR (private_from IS date(private_from) AND added_by IS NOT NULL));

-- Whether the accounts this bank adds later are private too.
ALTER TABLE items ADD COLUMN new_accounts_private INTEGER NOT NULL DEFAULT 0
  CHECK (new_accounts_private IN (0, 1) AND (new_accounts_private = 0 OR linked_by IS NOT NULL));

-- Accounts deleted with the person who kept them private, at a bank that stays: a sync must not bring them back.
CREATE TABLE skipped_accounts (
  account_id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES items(item_id) ON DELETE CASCADE
);
CREATE INDEX idx_skipped_accounts_item ON skipped_accounts(item_id);
