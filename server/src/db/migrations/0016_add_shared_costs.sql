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
  percent INTEGER CHECK (typeof(percent) IN ('integer', 'null') AND percent BETWEEN 1 AND 100),
  fixed_amount REAL CHECK (typeof(fixed_amount) IN ('real', 'null') AND fixed_amount > 0),
  -- What owed_by owes paid_by for it, to the cent; negative for a refund.
  amount REAL NOT NULL CHECK (typeof(amount) = 'real'),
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
  amount REAL NOT NULL CHECK (typeof(amount) = 'real' AND amount > 0),
  paid_on TEXT NOT NULL CHECK (paid_on IS date(paid_on)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (from_id != to_id)
);
CREATE INDEX idx_settle_ups_from ON settle_ups(from_id);
CREATE INDEX idx_settle_ups_to ON settle_ups(to_id);

-- The usual split between two people, when it isn't half: how much, in percent, second_id pays. One row for a
-- pair, whoever set it, and gone with either of them.
CREATE TABLE usual_splits (
  first_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  second_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  second_percent INTEGER NOT NULL CHECK (typeof(second_percent) = 'integer' AND second_percent BETWEEN 1 AND 99),
  PRIMARY KEY (first_id, second_id),
  CHECK (first_id < second_id)
);
CREATE INDEX idx_usual_splits_second ON usual_splits(second_id);
