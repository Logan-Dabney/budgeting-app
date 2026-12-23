-- Money you're owed back: a part of a charge that someone else owes you, and what they paid.
-- Adds two columns and an empty table; every split already there keeps counting as before.

-- Who owes you this part, in your own words. NULL: the part is yours.
ALTER TABLE transaction_splits ADD COLUMN owed_by TEXT;
-- The day you stopped expecting it ('YYYY-MM-DD'): what wasn't paid back counts as your spending.
-- NULL while you still expect it. Whether it is paid in full is worked out from paybacks, never stored.
ALTER TABLE transaction_splits ADD COLUMN owed_closed_on TEXT;

-- Money that paid an owed part back: from a transaction of yours, or cash.
CREATE TABLE paybacks (
  id INTEGER PRIMARY KEY,
  split_id INTEGER NOT NULL REFERENCES transaction_splits(id) ON DELETE CASCADE,
  transaction_id TEXT REFERENCES transactions(transaction_id) ON DELETE CASCADE, -- the money that came in; NULL = cash
  amount REAL NOT NULL CHECK (typeof(amount) = 'real' AND amount > 0), -- one payment can cover several parts, each with its own row
  paid_on TEXT CHECK (paid_on GLOB '????-??-??'), -- the day, for cash only: a transaction has its own date
  UNIQUE (split_id, transaction_id),
  CHECK ((transaction_id IS NULL) = (paid_on IS NOT NULL))
);
CREATE INDEX idx_paybacks_transaction ON paybacks(transaction_id);
