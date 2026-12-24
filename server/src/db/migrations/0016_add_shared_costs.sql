-- Who owes whom (issue #131): a charge one person paid and another owes a part of, and the payments
-- that settle it. The budget never reads any of this: it counts each charge once, whoever paid.

CREATE TABLE shared_costs (
  id INTEGER PRIMARY KEY,
  -- NULL once the charge is gone (its bank was unlinked): what is owed for it stays, under the name and day below.
  transaction_id TEXT UNIQUE REFERENCES transactions(transaction_id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  date TEXT NOT NULL CHECK (date IS date(date)),
  paid_by INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  owed_by INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  -- How much of it owed_by pays: a percentage, which follows the charge when its amount changes, or an amount.
  percent INTEGER CHECK (percent BETWEEN 1 AND 100),
  fixed_amount REAL CHECK (fixed_amount > 0),
  amount REAL NOT NULL, -- what owed_by owes paid_by for it, to the cent; negative for a refund
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (paid_by != owed_by),
  CHECK ((percent IS NULL) != (fixed_amount IS NULL))
);
CREATE INDEX idx_shared_costs_paid_by ON shared_costs(paid_by);
CREATE INDEX idx_shared_costs_owed_by ON shared_costs(owed_by);

-- Money one person gave another to settle that. Only a record: the app moves no money.
CREATE TABLE settle_ups (
  id INTEGER PRIMARY KEY,
  from_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  to_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  amount REAL NOT NULL CHECK (amount > 0),
  paid_on TEXT NOT NULL CHECK (paid_on IS date(paid_on)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (from_id != to_id)
);
CREATE INDEX idx_settle_ups_from ON settle_ups(from_id);
CREATE INDEX idx_settle_ups_to ON settle_ups(to_id);

-- The usual split between two people: each pays in proportion to theirs, so 50 and 50 is half.
ALTER TABLE people ADD COLUMN split_weight INTEGER NOT NULL DEFAULT 50 CHECK (split_weight BETWEEN 1 AND 99);
