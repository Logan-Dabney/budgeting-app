-- Private accounts (issue #131). One is seen only by who added it, and counts for nobody: everything both
-- people see reads the shared_ views (db/schema.ts), never the tables. test/db/private-data.test.ts checks every query.

-- The first day it is private; NULL: everyone sees it. '0001-01-01': private since it came into the app. With
-- nobody in added_by, nobody sees it: what is kept of a deleted one (domains/accounts/former-account-service.ts).
ALTER TABLE accounts ADD COLUMN private_from TEXT
  CHECK (private_from IS date(private_from));

-- 1: everyone saw it before its account was private, so they still do, and past months don't change. Set on the rows
-- that are there on that day, not worked out from their date: an older one the bank or a file brings later is private.
-- Means nothing for an account everyone sees.
ALTER TABLE transactions ADD COLUMN stays_shared INTEGER NOT NULL DEFAULT 0 CHECK (stays_shared IN (0, 1));
ALTER TABLE investment_transactions ADD COLUMN stays_shared INTEGER NOT NULL DEFAULT 0 CHECK (stays_shared IN (0, 1));

-- Whether the accounts this bank adds later are private too.
ALTER TABLE items ADD COLUMN new_accounts_private INTEGER NOT NULL DEFAULT 0
  CHECK (new_accounts_private IN (0, 1) AND (new_accounts_private = 0 OR linked_by IS NOT NULL));

-- Accounts deleted with the person who kept them private, at a bank that stays: a sync must not bring them back.
CREATE TABLE skipped_accounts (
  account_id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES items(item_id) ON DELETE CASCADE
);
CREATE INDEX idx_skipped_accounts_item ON skipped_accounts(item_id);
